// Local Gateway enhancements. Loaded after app.js; it upgrades existing views with
// real backend data (client dashboard, GitHub connection, provider credentials, push)
// without altering the current layout or markup.
// One explicit fresh link for admin and legacy dashboard entry points.
let freshGithubPending=false;
window.startFreshGithubConnection=async function(options={}){
  const tr=(en,ar)=>lang==='ar'?ar:en;
  if(freshGithubPending)return;
  const owner=currentUser?.id;
  if(!owner)return;
  const valid=()=>currentUser?.id===owner&&(!options.isCurrent||options.isCurrent());
  freshGithubPending=true;
  try{
    // Same-tab redirect avoids stranded about:blank windows and ambiguity
    // between the user's Gateway account and a separate OAuth popup.
    const next=await api('/api/github/connect',{method:'POST'});
    if(!valid())return;
    const target=new URL(next.url);
    if(target.protocol!=='https:'||target.hostname!=='github.com'||
       target.pathname!=='/login/oauth/authorize')
      throw new Error(tr('Invalid GitHub authorization address.','عنوان تفويض GitHub غير صالح.'));
    // Returning through /api/github/callback restores the Gateway page.
    window.location.assign(target.href);
  }catch(error){
    toast(error.message);
  }finally{
    freshGithubPending=false;
  }
};
// Discard displayed connection metadata in this and other tabs after mutation.
window.addEventListener('storage',event=>{
  if(event.key==='og-github-revision:'+currentUser?.id)window.dispatchEvent(new CustomEvent('gateway-github-changed',{detail:{owner:currentUser?.id}}));
});
window.addEventListener('gateway-github-changed',event=>{
  if(event.detail?.owner!==currentUser?.id)return;
  for(const id of ['connectionsGithub','clientGithubPanel']){
    const box=document.getElementById(id);if(box)box.replaceChildren(textElement('p',lang==='ar'?'تغير اتصال GitHub. افتح الاتصالات للتحقق.':'GitHub connection changed. Reopen Connections to verify.'));
  }
});
// One explicit review for customer, admin and legacy Disconnect entry points.
window.disconnectGithubWithReview=async function(){
  if(window.githubDisconnectReviewOpen)return false;
  const owner=currentUser?.id,tr=(en,ar)=>lang==='ar'?ar:en;
  if(!owner)return false;
  async function ensureOwnedNativeIdle(copy){
    // Native session status belongs to the browser/direct Native route.
    // Python validates GitHub ownership and snapshots, never Native status.
    if(!window.nativeDirectTest?.active?.())
      throw Error(tr('OpenCode Native must be available before deleting local project copies.','يجب أن يكون OpenCode Native متصلًا قبل حذف النسخ المحلية.'));
    const workspace=await api('/api/workspaces/'+encodeURIComponent(copy.id));
    if(workspace.id!==copy.id||!workspace.native_directory)
      throw Error(tr('Owned project directory is unavailable.','مجلد المشروع المملوك غير متاح.'));
    const association=await api('/api/projects/'+encodeURIComponent(workspace.project_id)+'/native-binding');
    if(!association?.binding)return;
    if(association.binding.workspace_id!==workspace.id)
      throw Error('Project Native binding does not match the selected workspace');
    const statuses=await window.nativeDirectTest.direct('session/status',{directory:workspace.native_directory});
    const current=statuses?.[association.binding.native_session_id];
    if(!statuses||typeof statuses!=='object'||(current&&current.type!=='idle'))
      throw Error(tr('Stop the Native conversation before GitHub disconnect.','أوقف تنفيذ محادثة Native قبل فصل GitHub.'));
  }
  window.githubDisconnectReviewOpen=true;
  let dialog;
  try{
    const plan=await api('/api/github/disconnect/workspaces');
    if(currentUser?.id!==owner)return false;
    dialog=document.createElement('dialog');dialog.className='manage-card';
    dialog.style.cssText='width:min(680px,92vw);max-height:85vh;overflow:auto;box-sizing:border-box';
    dialog.setAttribute('aria-labelledby','githubDisconnectTitle');
    const title=textElement('h3',tr('Disconnect GitHub','فصل GitHub'));title.id='githubDisconnectTitle';
    dialog.append(title,textElement('p',tr('Revoke this GitHub account’s authorization for this app. Select imported copies to save and delete, or preserve them for 73 hours. Unsaved work stays protected. Internal projects and conversations remain.','إلغاء تفويض حساب GitHub لهذا التطبيق. اختر نسخ المشاريع لحفظها وحذفها، أو احتفظ بها 73 ساعة. تبقى التعديلات غير المحفوظة محمية، والمشاريع الداخلية والمحادثات محفوظة.')));
    const selected=[],table=document.createElement('table'),head=document.createElement('thead'),hr=document.createElement('tr');
    for(const label of [tr('Select','اختيار'),tr('Project / destination','المشروع / وجهة الحفظ'),tr('Review','المراجعة')])hr.append(textElement('th',label));head.append(hr);table.append(head);
    const tbody=document.createElement('tbody');table.append(tbody);
    for(const copy of plan.workspaces){
      const row=document.createElement('tr'),choice=document.createElement('input');choice.type='checkbox';choice.checked=!copy.blocked;choice.disabled=!!copy.blocked;choice.setAttribute('aria-label',copy.name);
      const cell=document.createElement('td');cell.append(choice);row.append(cell);
      const name=textElement('td',copy.name+' · '+copy.repository+' → '+copy.branch),review=document.createElement('td');name.style.overflowWrap='anywhere';
      if(copy.blocked)review.textContent=copy.blocked;
      else{
        const details=document.createElement('details');details.append(textElement('summary',copy.changes.length+tr(' changed files',' ملفات متغيرة')+' · '+(copy.ahead??'?')+tr(' unpushed commits',' commits غير مرفوعة')));
        const list=document.createElement('ul');list.style.cssText='max-height:160px;overflow:auto;overflow-wrap:anywhere';
        for(const item of copy.changes)list.append(textElement('li',item.status+' '+item.path));details.append(list);review.append(details);
      }
      row.append(name,review);tbody.append(row);selected.push({copy,choice});
    }
    const wrap=document.createElement('div');wrap.style.overflowX='auto';wrap.append(table);if(plan.workspaces.length)dialog.append(wrap);
    const feedback=textElement('p');feedback.setAttribute('role','status');feedback.setAttribute('aria-live','polite');
    const save=textElement('button',tr('Save to GitHub, delete selected copies and disconnect','حفظ إلى GitHub وحذف النسخ المختارة ثم الفصل'),'button');
    const keep=textElement('button',tr('Disconnect and keep files for 73 hours','فصل والاحتفاظ بالملفات 73 ساعة'),'button ghost');
    const cancel=textElement('button',tr('Cancel','إلغاء'),'button ghost');for(const b of [save,keep,cancel])b.type='button';
    save.disabled=!selected.some(x=>!x.copy.blocked);
    dialog.append(feedback,save,keep,cancel);document.body.append(dialog);dialog.showModal();
    return await new Promise(resolve=>{
      let busy=false,deleted=0;
      const finish=value=>{dialog.close();resolve(value);};
      cancel.onclick=()=>{if(!busy)finish(false);};
      dialog.oncancel=event=>{event.preventDefault();if(!busy)finish(false);};
      const execute=async remove=>{
        if(busy||currentUser?.id!==owner)return;
        const copies=selected.filter(x=>x.choice.checked&&!x.copy.blocked).map(x=>x.copy);
        if(remove&&!copies.length){feedback.textContent=tr('Select at least one working copy.','اختر نسخة مشروع واحدة على الأقل.');return;}
        busy=true;save.disabled=keep.disabled=cancel.disabled=true;
        try{
          const message=remove?tr('Commit and push the reviewed changes to the listed branches, verify them, then permanently delete these LOCAL copies: ','حفظ التعديلات ومزامنتها إلى الفروع المعروضة والتحقق منها، ثم حذف هذه النسخ المحلية نهائيًا: ')+copies.map(x=>x.name).join(', '):tr('Revoke the GitHub grant for this account and app? Files remain; GitHub’s browser login is unaffected.','إلغاء تفويض حساب GitHub لهذا التطبيق؟ تبقى الملفات، ولا يتغير تسجيل دخول GitHub في المتصفح.');
          if(!await window.confirmAction(message))return;
          for(const copy of remove?copies:[]){
            if(currentUser?.id!==owner)throw Error(tr('Account changed; operation stopped.','تغير الحساب؛ توقفت العملية.'));
            feedback.textContent=tr('Saving and verifying: ','حفظ والتحقق: ')+copy.name;
            await ensureOwnedNativeIdle(copy);
            const path='/api/github/disconnect/workspaces/'+encodeURIComponent(copy.id);
            const saved=await api(path,{method:'POST',body:JSON.stringify({connection_id:plan.connection_id,snapshot:copy.snapshot,action:'save'})});
            if(!saved.verified||!saved.snapshot)throw Error(tr('Remote save was not verified. Files preserved.','لم يُثبت الحفظ البعيد؛ الملفات محفوظة.'));
            if(currentUser?.id!==owner)throw Error(tr('Account changed; files preserved.','تغير الحساب؛ الملفات محفوظة.'));
            await ensureOwnedNativeIdle(copy);
            const result=await api(path,{method:'POST',body:JSON.stringify({connection_id:plan.connection_id,snapshot:saved.snapshot,action:'delete'})});
            if(!result.deleted)throw Error(tr('Local cleanup was not confirmed.','لم يُؤكد حذف النسخة المحلية.'));deleted++;
          }
          if(currentUser?.id!==owner)throw Error(tr('Account changed; operation stopped.','تغير الحساب؛ توقفت العملية.'));
          const result=await api('/api/github/disconnect',{method:'POST',body:JSON.stringify({connection_id:plan.connection_id})});
          toast(result.grant_revocation==='verified'?tr('Disconnected. GitHub grant revoked.','تم الفصل وإلغاء تفويض GitHub.'):tr('Disconnected locally. GitHub grant revocation needs review.','تم الفصل محليًا؛ إلغاء تفويض GitHub يحتاج مراجعة.'));
          // Invalidate already-open project/file trees in this browser and
          // other tabs. The backend independently blocks detached GitHub IDs.
          window.dispatchEvent(new CustomEvent('gateway-github-changed',{detail:{owner}}));
          try{localStorage.setItem('og-github-revision:'+owner,String(Date.now()));}catch(error){}
          finish(true);
        }catch(error){feedback.textContent=error.message+(deleted?tr(' Verified local copies already removed: ',' عدد النسخ المحفوظة التي حُذفت بالفعل: ')+deleted:'');}
        finally{busy=false;save.disabled=!selected.some(x=>!x.copy.blocked);keep.disabled=cancel.disabled=false;}
      };
      save.onclick=()=>execute(true);keep.onclick=()=>execute(false);
    });
  }catch(error){toast(error.message);return false;}
  finally{if(dialog)dialog.remove();window.githubDisconnectReviewOpen=false;}
};

// Explicit server-verified identity confirmation shared by customer/admin views.
window.renderGithubConfirmation=function(root,status,refresh){
  if(!status.pending)return;
  const item=status.pending,owner=currentUser?.id,tr=(en,ar)=>lang==='ar'?ar:en;
  const errorText=error=>{
    if(lang!=='ar')return error.message;
    if(error.message.startsWith('This GitHub account is already connected'))return 'حساب GitHub هذا مرتبط حاليًا بحساب آخر في OpenCode Gateway، ولا يمكن ربطه بحسابين في الوقت نفسه.\n\nيرجى تسجيل الدخول إلى حساب Gateway المرتبط بهذا GitHub وإجراء Disconnect أولًا، أو اختيار حساب GitHub آخر.\n\nتسجيل الخروج وحده لا يفصل ربط GitHub.';
    if(error.message.startsWith('This Gateway account email is not'))return 'غير مصرح بربط GitHub: يجب أن يطابق بريدك المسجل والمُوثَّق في المنصة البريد الأساسي الموثَّق في GitHub. استخدم حساب GitHub المطابق أو صحّح بريد المنصة عبر التحقق الرسمي ثم أعد الربط.';
    if(error.message.startsWith('GitHub email authorization denied'))return 'غير مصرح بربط GitHub بهذا البريد: العنوان المُدخل لا يطابق البريد الأساسي الموثَّق لحساب GitHub المحدد. لم تُرسل أي رسالة تفعيل. تحقق من البريد ثم أعد المحاولة.';
    if(error.message.startsWith('GitHub email could not be verified'))return 'تعذر التحقق من البريد. راجع البريد الأساسي لحساب GitHub الذي اخترته.';
    if(error.message.startsWith('GitHub email verification is unavailable'))return 'التحقق من بريد GitHub غير متاح. يلزم فحص صلاحية قراءة البريد وخدمة الإرسال.';
    if(error.message==='Incorrect GitHub verification code')return 'رمز التحقق من GitHub غير صحيح.';
    if(error.message.startsWith('GitHub code is expired'))return 'رمز GitHub منتهي أو غير متاح. اطلب رمزًا جديدًا.';
    if(error.message.startsWith('GitHub connection verification is disabled'))return 'خدمة التحقق من ربط GitHub معطلة من الإدارة؛ لا يمكن إنشاء ربط جديد.';
    if(error.message.startsWith('Wait before requesting'))return 'انتظر قبل محاولة التحقق من بريد GitHub مرة أخرى.';
    if(error.message.startsWith('Verify the code sent'))return 'تحقق من رمز بريد GitHub قبل تأكيد الربط.';
    return error.message;
  };
  const box=textElement('section','','manage-card github-confirmation');
  box.setAttribute('aria-label',tr('Confirm GitHub identity','تأكيد هوية GitHub'));
  box.append(textElement('h3',tr('Confirm the GitHub account','تأكيد حساب GitHub')),
    textElement('p',tr('You are linking @','أنت تربط @')+item.github_login+tr(' to this Gateway account. Continue only if this is your intended account.',' بحسابك الحالي في Gateway. أكمل فقط إذا كان هذا الحساب الذي تقصده.')));
  const select=document.createElement('select');select.setAttribute('aria-label',tr('Authorized installation','التثبيت المصرح به'));
  select.add(new Option(tr('Select your installation','اختر التثبيت الخاص بك'),''));
  for(const installation of item.installations)select.add(new Option(installation.login+' · '+installation.id,String(installation.id)));
  const accepted=document.createElement('input');accepted.type='checkbox';
  const label=textElement('label');label.append(accepted,document.createTextNode(tr('I confirm @','أؤكد اختيار @')+item.github_login));
  const feedback=textElement('p');feedback.setAttribute('role','status');
  const confirm=textElement('button',tr('Confirm connection','تأكيد الربط'),'button');confirm.type='button';confirm.disabled=true;
  let emailVerified=item.email_verification?.verified===true;
  const update=()=>{confirm.disabled=!accepted.checked||!select.value||!emailVerified;};select.onchange=update;accepted.onchange=update;
  confirm.onclick=async()=>{
    if(confirm.disabled||currentUser?.id!==owner)return;
    confirm.disabled=true;
    try{await api('/api/github/confirm',{method:'POST',body:JSON.stringify({connection_id:item.connection_id,github_user_id:item.github_user_id,installation_id:Number(select.value)})});
      if(currentUser?.id===owner){toast(tr('GitHub connection confirmed.','تم تأكيد ربط GitHub.'));await refresh();}
    }catch(error){if(currentUser?.id===owner){feedback.textContent=errorText(error);update();}}
  };
  const cancel=textElement('button',tr('Cancel / choose another account','إلغاء / اختيار حساب آخر'),'button ghost');cancel.type='button';
  cancel.onclick=async()=>{if(currentUser?.id!==owner)return;cancel.disabled=true;try{await api('/api/github/disconnect',{method:'POST',body:JSON.stringify({connection_id:item.connection_id})});if(currentUser?.id===owner)await refresh();}catch(error){feedback.textContent=errorText(error);cancel.disabled=false;}};
  let activateCodeCountdown=()=>{};
  {
    const proof=textElement('section','','github-email-proof');
    proof.append(textElement('h4',tr('Verify GitHub account ownership','التحقق من ملكية حساب GitHub')),
      textElement('p',tr('Enter the verified primary email of your GitHub account. It must match the email registered and verified on this Gateway account. Both GitHub OAuth and a 60-second email code are required.','أدخل البريد الأساسي الموثَّق في GitHub، ويجب أن يطابق البريد المسجَّل والمُوثَّق لحسابك في المنصة. يتطلب الربط تفويض GitHub ورمز بريد صالحًا لمدة 60 ثانية.')));
    const emailLabel=textElement('label',tr('GitHub primary email','البريد الإلكتروني الأساسي المرتبط بحساب GitHub'));
    const email=document.createElement('input');email.type='email';email.autocomplete='off';email.required=true;email.maxLength=254;email.setAttribute('aria-label',tr('GitHub primary email','البريد الإلكتروني الأساسي المرتبط بحساب GitHub'));emailLabel.append(email);
    const send=textElement('button',tr('Verify email and send code','التحقق من البريد وإرسال الرمز'),'button ghost');send.type='button';
    const code=document.createElement('input');code.type='text';code.inputMode='numeric';code.autocomplete='one-time-code';code.maxLength=6;code.pattern='[0-9]{6}';code.setAttribute('aria-label',tr('GitHub email verification code','رمز التحقق من بريد GitHub'));code.hidden=emailVerified;
    const verify=textElement('button',tr('Verify code','تحقق من الرمز'),'button');verify.type='button';verify.hidden=emailVerified;
    const note=textElement('p',emailVerified?tr('GitHub email verified.','تم التحقق من بريد GitHub.'):'');note.setAttribute('role','alert');
    note.setAttribute('aria-live','assertive');note.setAttribute('tabindex','-1');
    note.classList.add('github-email-verification-feedback');
    note.style.cssText='display:block;min-height:1.5em;padding:8px 10px;margin:6px 0;border-radius:7px;white-space:pre-wrap;overflow-wrap:anywhere;';
    const setProofFeedback=(message,isError=false)=>{
      note.textContent=message;
      note.style.color=isError?'#a52323':'';
      note.style.background=isError?'#fff1f1':'';
      note.style.border=isError?'1px solid #d66':'1px solid transparent';
      if(isError){note.hidden=false;note.focus();note.scrollIntoView?.({block:'nearest',behavior:'smooth'});}
    };
    const countdown=textElement('p','','github-email-countdown');countdown.setAttribute('role','status');countdown.setAttribute('aria-live','off');
    let expiryTimer=null;
    let expiresAt=Date.parse(item.email_verification?.expires_at||'');
    const stopCountdown=()=>{if(expiryTimer!==null){document.defaultView?.clearInterval(expiryTimer);expiryTimer=null;}};
    const tickCountdown=()=>{
      if(!proof.isConnected||currentUser?.id!==owner){stopCountdown();return;}
      if(emailVerified||!Number.isFinite(expiresAt)){countdown.textContent='';return;}
      const seconds=Math.max(0,Math.ceil((expiresAt-Date.now())/1000));
      countdown.textContent=seconds
        ?tr('Verification code expires in '+seconds+'s.','تنتهي صلاحية رمز GitHub بعد '+seconds+' ثانية.')
        :tr('Code expired. Request a new code.','انتهت صلاحية رمز GitHub؛ اطلب رمزًا جديدًا.');
      verify.disabled=seconds===0;send.disabled=seconds>0;
    };
    const startCountdown=()=>{
      stopCountdown();
      if(!Number.isFinite(expiresAt)||emailVerified)return;
      tickCountdown();
      expiryTimer=document.defaultView?.setInterval(tickCountdown,1000);
    };
    send.onclick=async()=>{
      if(send.disabled||currentUser?.id!==owner)return;if(!email.reportValidity())return;send.disabled=true;emailVerified=false;update();
      try{const result=await api('/api/github/pending/email/send',{method:'POST',body:JSON.stringify({connection_id:item.connection_id,email:email.value.trim()})});if(currentUser?.id!==owner)return;
        if(result.sent!==true||!Number.isFinite(Date.parse(result.expires_at)))throw Error(tr('Verification expiry was not confirmed. Try again.','لم يتم تأكيد وقت انتهاء الرمز؛ أعد المحاولة.'));
        expiresAt=Date.parse(result.expires_at);
        emailVerified=false;update();code.value='';code.hidden=verify.hidden=false;note.textContent=tr('Email matched. Verification code sent.','تمت مطابقة البريد وإرسال رمز التحقق.');startCountdown();code.focus();
      }catch(error){setProofFeedback(errorText(error),true);}finally{send.disabled=Number.isFinite(expiresAt)&&!emailVerified&&Date.now()<expiresAt;}
    };
    verify.onclick=async()=>{
      if(verify.disabled||currentUser?.id!==owner)return;
      if(!/^[0-9]{6}$/.test(code.value)){setProofFeedback(tr('Enter the six-digit code.','أدخل الرمز المكوّن من ستة أرقام.'),true);return;}
      if(!emailVerified&&Number.isFinite(expiresAt)&&expiresAt<=Date.now()){note.textContent=tr('Code expired; request a new one.','انتهت صلاحية الرمز؛ اطلب رمزًا جديدًا.');tickCountdown();return;}
      verify.disabled=true;
      try{const result=await api('/api/github/pending/email/verify',{method:'POST',body:JSON.stringify({connection_id:item.connection_id,code:code.value})});if(currentUser?.id!==owner)return;
        emailVerified=result.verified===true;update();if(emailVerified){stopCountdown();countdown.textContent='';email.value='';code.value='';code.hidden=verify.hidden=true;send.textContent=tr('Send a fresh code','إرسال رمز جديد');note.textContent=tr('GitHub email verified. Confirm the account below.','تم التحقق من بريد GitHub. أكّد الحساب أدناه.');}
      }catch(error){setProofFeedback(errorText(error),true);}finally{verify.disabled=false;}
    };
    proof.append(note,emailLabel,send,code,verify,countdown);box.append(proof);
    activateCodeCountdown=()=>{if(item.email_verification?.sent&&!emailVerified&&Number.isFinite(expiresAt))startCountdown();};
    if(item.installations.length)box.append(select,label,confirm);
  }
  if(!item.installations.length){
    box.append(textElement('p',tr('This account has no authorized installation of this app. Install it on your own repositories first.','لا يوجد تثبيت مصرح لهذا التطبيق على هذا الحساب. ثبّته على مستودعاتك أولًا.')));
    const install=textElement('button',tr('Install on my GitHub account','تثبيت على حسابي في GitHub'),'button');install.type='button';
    install.onclick=async()=>{if(currentUser?.id!==owner||install.disabled)return;install.disabled=true;
      try{const next=await api('/api/github/pending/install',{method:'POST',body:JSON.stringify({connection_id:item.connection_id})});if(currentUser?.id!==owner)return;const url=new URL(next.url);if(url.protocol!=='https:'||url.hostname!=='github.com'||!url.pathname.startsWith('/apps/'))throw Error('Invalid GitHub installation URL');window.location.assign(url.href);}
      catch(error){feedback.textContent=errorText(error);}finally{install.disabled=false;}
    };box.append(install);
  }
  box.append(cancel,feedback);root.append(box);
  // Mount first: initial pending GitHub OTP can be restored after a refresh.
  activateCodeCountdown();
};
(function () {
  function applyGithubCard(status) {
    var state = document.getElementById('githubCardState');
    var detail = document.getElementById('githubCardDetail');
    var connect = document.getElementById('connectGithubButton');
    var disconnect = document.getElementById('disconnectGithubButton');
    if (!state) return;
    if (status && status.connected) {
      state.textContent = 'Connected';
      if (detail) detail.textContent = status.account_login || '';
      if (connect) connect.hidden = true;
      if (disconnect) disconnect.hidden = false;
    } else {
      state.textContent = 'Not connected';
      if (detail) detail.textContent = (status && status.available) ? 'GitHub App is ready to connect.' : ((status && status.reason) || 'GitHub App is not configured');
      if (connect) connect.hidden = !(status && status.available);
      if (disconnect) disconnect.hidden = true;
    }
  }

  var connectButton = document.getElementById('connectGithubButton');
  if (connectButton) connectButton.onclick = function () { void window.startFreshGithubConnection(); };
  var disconnectButton = document.getElementById('disconnectGithubButton');
  if (disconnectButton) disconnectButton.onclick = async function () {
    try { if(!await window.disconnectGithubWithReview())return; await loadProjects(); toast('GitHub disconnected'); }
    catch (error) { toast(error.message); }
  };

  loadProjects = async function () {
    var data = await api('/api/dashboard');
    applyGithubCard(data.github);
    var list = document.getElementById('projectList');
    if (!list) return;
    list.replaceChildren();
    if (!data.projects.length) { list.append(textElement('p', t('noProjects'))); return; }
    data.projects.forEach(function (project) {
      var card = textElement('div', '', 'project-card');
      card.append(textElement('strong', project.name + ' · ' + project.source_type));
      if (project.remote_url) card.append(textElement('small', project.remote_url + ' · ' + (project.remote_branch || '')));
      if (!project.workspaces.length) card.append(textElement('small', 'No workspace yet'));
      project.workspaces.forEach(function (workspace) {
        var button = textElement('button', 'Open · ' + workspace.status + ' · ' + workspace.session_count + ' session(s)', 'button ghost');
        button.onclick = function () { openWorkspace(project, workspace); };
        card.append(button);
      });
      list.append(card);
    });
  };

  refreshGit = async function () {
    if (!activeWorkspace) return;
    ensureProviderButton();
    var state = await api('/api/workspaces/' + activeWorkspace.id + '/git/status');
    document.getElementById('commitButton').disabled = state.clean;
    var button = document.getElementById('pushButton');
    button.disabled = !state.push_available;
    button.title = state.push_available ? ('Push to ' + (state.remote_branch || 'remote')) : 'This project has no connected GitHub remote';
    document.getElementById('gitSummary').textContent = state.changes.length + ' ' + t('changedFiles') + ' · ' +
      (state.head ? state.head.slice(0, 8) : t('noCommits')) + (state.remote_branch ? (' · ' + state.remote_branch) : '');
  };

  var pushButton = document.getElementById('pushButton');
  if (pushButton) pushButton.onclick = async function () {
    if (!activeWorkspace) return;
    pushButton.disabled = true;
    try {
      var result = await api('/api/workspaces/' + activeWorkspace.id + '/git/push', { method: 'POST' });
      toast(result.verified ? ('Pushed ' + result.branch) : ('OpenCode processed the Git push request for ' + (result.branch || 'this project') + '. Review Native tool output and remote status.'));
      await refreshGit();
    } catch (error) { toast(error.message); pushButton.disabled = false; }
  };

  // --- Admin Console: a separate multi-page section for admin/owner only ---
  var ADMIN_ROLES = ['customer', 'support', 'finance', 'admin', 'owner'];
  var adminView = 'overview';
  var admin = function () { return ['admin', 'owner'].includes(currentUser && currentUser.role); };

  function adminMetric(overview, path) {
    var value = overview;
    path.split('.').forEach(function (key) { value = (value === undefined || value === null) ? undefined : value[key]; });
    return (value === undefined || value === null) ? 'Not available yet' : value;
  }

  function adminCells(row, values) { values.forEach(function (v) { row.append(textElement('td', v === null || v === undefined ? '—' : String(v))); }); }

  async function loadAdminOverview() {
    const shortcuts=document.getElementById('adminOverviewShortcuts');
    shortcuts.replaceChildren();
    for(const [view,label] of [['reports',tr('Period reports','تقارير الفترات')],['email',tr('Support and email','الدعم والبريد')],
      ['health',tr('Platform status','حالة المنصة')],['audit',tr('Audit log','سجل التدقيق')]]){
      const jump=textElement('button',label,'button ghost');jump.type='button';
      jump.onclick=()=>window.openAdminView(view);shortcuts.append(jump);
    }
    var o = await api('/api/admin/overview');
    var stats = document.getElementById('adminOverviewStats'); stats.replaceChildren();
    [['Total users', 'users.total'], ['Active users', 'users.active'], ['Suspended users', 'users.suspended'], ['Admin users', 'users.admins'], ['Owner users', 'users.owners'], ['Trial users', 'users.trial_active'], ['Expired trials', 'users.trial_expired'], ['Projects', 'projects.total'], ['Workspaces', 'workspaces.total'], ['Sessions', 'sessions.total'], ['Plans', 'plans.total'], ['Active plans', 'plans.active']].forEach(function (m) { m[0] = tr(m[0], ({'Total users':'إجمالي المستخدمين','Active users':'المستخدمون النشطون','Suspended users':'المستخدمون الموقوفون','Admin users':'مستخدمون إداريون','Owner users':'الملاك','Trial users':'مستخدمو التجربة','Expired trials':'تجارب منتهية','Projects':'المشاريع','Workspaces':'مساحات العمل','Sessions':'الجلسات','Plans':'الخطط','Active plans':'خطط نشطة'})[m[0]]);
      var card = textElement('article', '');
      card.append(textElement('small', m[0]));
      var b = document.createElement('b'); b.textContent = adminMetric(o, m[1]); card.append(b);
      stats.append(card);
    });
    var body = document.getElementById('adminIntegrationsBody'); body.replaceChildren();
    [['GitHub configured', o.integrations.github.configured ? 'yes' : 'no'], ['GitHub connected users', o.integrations.github.connected_users], ['OpenCode runtime mode', o.runtime.mode], ['OpenCode healthy', o.runtime.healthy == null ? tr('Check Platform status', 'راجع حالة المنصة') : o.runtime.healthy ? 'yes' : 'no'], ['Payments', o.payments.status === 'not_available' ? 'Not available yet' : o.payments.status]].forEach(function (r) {
      var yes = tr('yes', 'نعم'), no = tr('no', 'لا'), nay = tr('Not available yet', 'غير متاح بعد');
      r[0] = tr(r[0], ({'GitHub configured': 'GitHub مكوّن', 'GitHub connected users': 'مستخدمون مرتبطون بـGitHub', 'OpenCode runtime mode': 'وضع تشغيل OpenCode', 'OpenCode healthy': 'OpenCode سليم', 'Payments': 'المدفوعات'})[r[0]]);
      if (r[1] === 'yes') r[1] = yes; else if (r[1] === 'no') r[1] = no; else if (r[1] === 'Not available yet') r[1] = nay;
      var tr2 = document.createElement('tr'); tr2.append(textElement('th', r[0])); tr2.append(textElement('td', String(r[1]))); body.append(tr2);
    });
  }

  async function adminPatchUser(id, payload) {
    try { await api('/api/admin/users/' + id, { method: 'PATCH', body: JSON.stringify(payload) }); apiMessage('adminUserMessage', 'Saved'); await gridUsers(); return true; }
    catch (error) { apiMessage('adminUserMessage', error.message, true); return false; }
  }

  async function loadAdminUsersData() {
    var list = await api('/api/admin/users');
    var body = document.getElementById('adminUsersBody'); body.replaceChildren();
    list.forEach(function (u) {
      var row = document.createElement('tr');
      row.append(textElement('td', u.username));
      row.append(textElement('td', u.email));
      var roleTd = document.createElement('td');
      var select = document.createElement('select'); select.className = 'admin-role-select';
      ADMIN_ROLES.forEach(function (r) { var opt = document.createElement('option'); opt.value = r; opt.textContent = r; if (r === u.role) opt.selected = true; select.append(opt); });
      select.disabled=currentUser.role!=='owner'||u.id===currentUser.id||u.role==='owner';select.onchange = function () { adminPatchUser(u.id, { role: select.value }); };
      roleTd.append(select); row.append(roleTd);
      adminCells(row, [statusText(u.status), u.trial_remaining_days + ' ' + tr('days', 'يوم'), fmtDate(u.trial_ends_at), u.plan || tr('Not assigned', 'غير محدد'), u.last_login_at ? new Date(u.last_login_at).toLocaleString(lang === 'ar' ? 'ar' : 'en-GB') : tr('Never', 'أبدًا'), fmtDate(u.created_at), (u.projects_count || 0) + ' / ' + (u.workspaces_count || 0)]);
      var actions = document.createElement('td'); actions.className = 'admin-row-actions';
      var toggle = textElement('button', u.status === 'active' ? tr('Disable', 'تعطيل') : tr('Activate', 'تفعيل'), 'button ghost small');
      toggle.onclick = function () { adminPatchUser(u.id, { status: u.status === 'active' ? 'suspended' : 'active' }); };
      var extend = textElement('button', tr('Extend trial', 'تمديد التجربة'), 'button ghost small');
      extend.onclick = async function () { var d = await window.requestInput('Extend trial by how many days?', '10'); if (d === null) return; var n = Number(d); if (!isFinite(n) || n < 0) { toast('Invalid days'); return; } adminPatchUser(u.id, { trial_days: n }); };
      actions.append(toggle); actions.append(extend); row.append(actions);
      body.append(row);
    });
  }

  let workspaceProjectFilter=null;
  async function loadAdminProjects() {
    const accountId=currentUser?.id;
    const body=document.getElementById('adminProjectsBody');
    const status=document.getElementById('adminProjectCounts');
    const filters=document.getElementById('adminProjectFilters');
    filters.replaceChildren();
    const canRender=()=>currentUser?.id===accountId&&['admin','owner'].includes(currentUser?.role);
    body.replaceChildren();
    status.textContent=tr('Loading customer projects…','جارٍ تحميل مشاريع العملاء…');
    let data;
    try{
      data=await api('/api/admin/projects');
    }catch{
      if(canRender())status.textContent=tr('Could not load customer projects. Click Customer projects to retry.',
        'تعذّر تحميل مشاريع العملاء. اضغط «مشاريع العملاء» للمحاولة مجددًا.');
      return;
    }
    if(!canRender())return;
    const projects=data.filter(project=>!project.archived);
    const counts=projects.reduce((totals,project)=>{
      totals.set(project.source_type,(totals.get(project.source_type)||0)+1);
      return totals;
    },new Map());
    const labels={github:'GitHub',blank:tr('Local','محلي'),template:tr('Template','قالب')};
    const usage=[...counts].sort((a,b)=>b[1]-a[1]).map(([type,count])=>
      (labels[type]||type)+' '+count).join(' · ');
    status.textContent=usage?
      tr('Active projects by source','المشاريع غير المؤرشفة حسب المصدر')+' · '+usage:
      data.length?tr('No active projects.','لا توجد مشاريع غير مؤرشفة.'):
        tr('There are no customer projects yet.','لا توجد مشاريع عملاء حتى الآن.');
    data.sort((a,b)=>Date.parse(b.last_activity_at||b.created_at)-Date.parse(a.last_activity_at||a.created_at));
    const query=document.createElement('input');query.type='search';
    const searchLabel=textElement('label',tr('Search by project or owner','ابحث باسم المشروع أو المالك'),'field');searchLabel.append(query);
    const scope=document.createElement('select');
    scope.add(new Option(tr('All projects','جميع المشاريع'),'all'));
    scope.add(new Option(tr('Active','نشطة'),'active'));
    scope.add(new Option(tr('Archived','مؤرشفة'),'archived'));
    const scopeLabel=textElement('label',tr('Project status','حالة المشروع'),'field');scopeLabel.append(scope);
    filters.append(searchLabel,scopeLabel);
    const result=textElement('span','','admin-project-result');result.setAttribute('role','status');filters.append(result);
    body.closest('.table-wrap')?.classList.add('admin-responsive-table');
    const tableHeadings=[...body.closest('table').querySelectorAll('thead th')].map(cell=>cell.textContent);
    function render(){
      const term=query.value.trim().toLocaleLowerCase();
      const visible=data.filter(project=>(scope.value==='all'||project.archived===(scope.value==='archived'))&&
        [project.name,project.owner].some(value=>String(value||'').toLocaleLowerCase().includes(term)));
      body.replaceChildren();
      result.textContent=visible.length?tr('Projects shown: ','المشاريع المعروضة: ')+visible.length:tr('No matching projects.','لا توجد مشاريع مطابقة.');
      for(const project of visible){
        const row=document.createElement('tr');
        adminCells(row,[project.owner,project.name+(project.archived?' · '+tr('Archived','مؤرشف'):''),
          labels[project.source_type]||project.source_type,project.workspaces,project.sessions,
          project.last_activity_at?new Date(project.last_activity_at).toLocaleString(lang):'—']);
        const actions=textElement('td');const group=textElement('div','','grid-actions');
        group.append(window.adminRecordAction('icon-eye',tr('Review project','مراجعة المشروع'),()=>window.openAdminRecordReview(project.name,[
          [tr('Owner','المالك'),project.owner],[tr('Source','المصدر'),labels[project.source_type]||project.source_type],
          [tr('Status','الحالة'),project.archived?tr('Archived','مؤرشف'):tr('Active','نشط')],
          [tr('Created','تاريخ الإنشاء'),project.created_at?new Date(project.created_at).toLocaleString(lang):null],
          [tr('Last activity','آخر نشاط'),project.last_activity_at?new Date(project.last_activity_at).toLocaleString(lang):null]
        ])),window.adminRecordAction('icon-folder',tr('Project workspaces','مساحات عمل المشروع'),()=>{
          workspaceProjectFilter={id:project.id,name:project.name};return window.openAdminView('workspaces');
        }));actions.append(group);row.append(actions);
        [...row.cells].forEach((cell,index)=>{cell.dataset.label=tableHeadings[index];});body.append(row);
      }
    }
    query.oninput=scope.onchange=render;render();
  }
  async function loadAdminWorkspaces() {
    const body=document.getElementById('adminWorkspacesBody');
    const toolbar=document.getElementById('adminWorkspaceFilters');
    const status=document.getElementById('adminWorkspaceStatus');
    const owner=currentUser?.id;
    let projectFilter=workspaceProjectFilter;workspaceProjectFilter=null;
    body.replaceChildren();toolbar.replaceChildren();
    status.textContent=tr('Loading workspaces…','جارٍ تحميل مساحات العمل…');
    const search=document.createElement('input');search.type='search';
    const label=textElement('label',tr('Search by owner or project','ابحث بالمالك أو المشروع'),'field');label.append(search);
    const clear=textElement('button',tr('Show all workspaces','عرض جميع مساحات العمل'),'button ghost');clear.type='button';clear.hidden=!projectFilter;
    toolbar.append(label,clear);
    const headings=[...body.closest('table').querySelectorAll('thead th')].map(cell=>cell.textContent);
    let workspaces;
    try{workspaces=await api('/api/admin/workspaces');}
    catch(error){if(currentUser?.id===owner)status.textContent=error.message;return;}
    if(currentUser?.id!==owner||!toolbar.contains(search))return;
    const date=value=>value?new Date(value).toLocaleString(lang):'—';
    function render(){
      const term=search.value.trim().toLocaleLowerCase();
      const result=workspaces.filter(item=>(!projectFilter||item.project_id===projectFilter.id)&&
        [item.owner,item.project].some(value=>String(value||'').toLocaleLowerCase().includes(term)));
      status.textContent=(projectFilter?projectFilter.name+' · ':'')+(result.length?tr('Workspaces shown: ','مساحات العمل المعروضة: ')+result.length:
        tr('No matching workspaces.','لا توجد مساحات عمل مطابقة.'));
      body.replaceChildren();
      for(const item of result){
        const row=body.insertRow();adminCells(row,[item.owner,item.project,statusText(item.status),item.sessions,date(item.last_activity_at)]);
        const actions=row.insertCell();actions.append(window.adminRecordAction('icon-eye',tr('Review workspace','مراجعة مساحة العمل'),()=>
          window.openAdminRecordReview(item.project||tr('Workspace','مساحة العمل'),[
            [tr('Owner','المالك'),item.owner],[tr('Status','الحالة'),statusText(item.status)],
            [tr('Created','تاريخ الإنشاء'),date(item.created_at)],[tr('Last activity','آخر نشاط'),date(item.last_activity_at)],
            [tr('Sessions','الجلسات'),item.sessions],[tr('Base commit','معرّف نسخة الأساس'),item.base_commit_sha]
          ])));
        [...row.cells].forEach((cell,index)=>{cell.dataset.label=headings[index];});
      }
    }
    search.oninput=render;clear.onclick=()=>{projectFilter=null;clear.hidden=true;render();};render();
  }
  let adminGithubLoad=null;
  function loadAdminGithubAdmin() {
    if(!['admin','owner'].includes(currentUser?.role))return Promise.resolve();
    const owner=currentUser.id;
    if(adminGithubLoad?.owner===owner)return adminGithubLoad.promise;
    const section=document.querySelector('[data-admin-panel="github"]');if(!section)return Promise.resolve();
    let panel=document.getElementById('adminGithubPanel');
    // Older loaders replaced the entire section, removing this host and its title.
    if(!panel){panel=textElement('div','','admin-section');panel.id='adminGithubPanel';section.append(panel);}
    panel.replaceChildren();
    const heading=textElement('h2',tr('GitHub integration','تكامل GitHub'));
    const note=textElement('p',tr('OpenCode executes native GitHub tools through MCP. Gateway manages account authorization and repository ownership. GitHub is not used for platform sign-in.','ينفّذ OpenCode أدوات GitHub الأصلية عبر MCP. يدير Gateway تفويض الحسابات وملكية المستودعات. لا يُستخدم GitHub للدخول إلى المنصة.'));
    const nativeCard=textElement('section','','manage-card');nativeCard.setAttribute('aria-label',tr('Official Native GitHub integration','تكامل GitHub الأصلي الرسمي'));
    nativeCard.append(textElement('h3',tr('OpenCode · official GitHub MCP','OpenCode · GitHub MCP الرسمي')));
    const nativeGrid=textElement('div','','field-grid');
    for(const [caption,value] of [['MCP server URL','https://api.githubcopilot.com/mcp/'],['Transport','remote']]){
      const label=textElement('label','','field'),input=document.createElement('input');input.readOnly=true;input.value=value;input.setAttribute('aria-label',caption);label.append(textElement('span',caption),input);nativeGrid.append(label);
    }
    nativeCard.append(nativeGrid,textElement('p',tr('Official service settings only. Native connection and per-account authorization have not been verified by this page. No shared customer token is configured here.','هذه إعدادات الخدمة الرسمية فقط. لا تثبت هذه الصفحة اتصال Native أو تفويض كل حساب. لا يُضبط هنا رمز مشترك للعملاء.')));
    const nativeDocs=textElement('a',tr('Official OpenCode installation guide','دليل الربط الرسمي مع OpenCode'),'button ghost');nativeDocs.href='https://github.com/github/github-mcp-server/blob/main/docs/installation-guides/install-opencode.md';nativeDocs.target='_blank';nativeDocs.rel='noopener noreferrer';nativeCard.append(nativeDocs);
    nativeCard.append(textElement('p',tr('Remote authentication uses an authorized token or host OAuth App. The official local MCP distribution includes its own OAuth registration, but requires a separate runtime. These credentials cannot be substituted into the Gateway App form.','مصادقة الخدمة البعيدة تحتاج رمزًا مفوّضًا أو تطبيق OAuth للمضيف. تتضمن نسخة MCP المحلية الرسمية تسجيل OAuth خاصًا بها، لكنها تحتاج عملية تشغيل إضافية. لا يمكن وضع بياناتها بدل بيانات تطبيق Gateway أدناه.')));
    const gatewaySettings=textElement('details');gatewaySettings.append(textElement('summary',tr('Gateway repository authorization · App settings','تفويض مستودعات Gateway · إعدادات التطبيق')));
    gatewaySettings.append(textElement('p',tr('Existing Gateway repository connection. Saved server settings take priority. For first-time TEST setup, the registered platform App identifiers are suggested; each customer still authorizes their own repositories. Blank secrets preserve saved values.','الربط الحالي لمستودعات Gateway. الأولوية لإعدادات الخادم المحفوظة. في إعداد TEST الأولي تُقترح معرّفات تطبيق المنصة المسجّل؛ يفوّض كل عميل مستودعاته بنفسه. الحقول السرية الفارغة تحتفظ بالقيم المحفوظة.')));
    const status=textElement('p',tr('Checking configuration…','جارٍ فحص الإعدادات…'));status.setAttribute('role','status');
    const grid=textElement('div','','field-grid');
    const inputs=new Map();
    const form=document.createElement('form');form.className='manage-card';form.setAttribute('aria-label',tr('GitHub App configuration','إعدادات تطبيق GitHub'));
    const urls=textElement('details');urls.append(textElement('summary',tr('Callback and service URLs','عناوين العودة والخدمة')));
    const urlGrid=textElement('div','','field-grid');urls.append(urlGrid);
    for(const [caption,key] of [['App ID','app_id'],['App Slug','app_slug'],['OAuth Client ID','client_id'],['Public URL','public_base_url'],['Callback URL','callback_url'],['Webhook URL','webhook_url'],['API URL','api_base'],['GitHub URL','web_base']]){
      const label=textElement('label','','field'),input=document.createElement('input');input.readOnly=!['app_id','app_slug','client_id'].includes(key);input.placeholder='—';input.setAttribute('aria-label',caption);
      if(!input.readOnly){input.required=true;input.name=key;if(key==='app_id'){input.type='number';input.min='1';}else input.maxLength=key==='app_slug'?100:128;}
      label.append(textElement('span',caption),input);(input.readOnly?urlGrid:grid).append(label);inputs.set(key,input);
    }
    const configuration=textElement('div'),connection=textElement('p'),database=textElement('p');database.setAttribute('role','status');
    const authorize=textElement('button',tr('New GitHub connection','ربط GitHub جديد'),'button ghost');authorize.type='button';authorize.disabled=true;authorize.onclick=()=>window.startFreshGithubConnection();
    const refresh=textElement('button',tr('Refresh','تحديث'),'button ghost');refresh.type='button';refresh.onclick=loadAdminGithubAdmin;
    const credentialsPanel=textElement('details');credentialsPanel.append(textElement('summary',tr('Update App credentials','تحديث بيانات اعتماد التطبيق')));
    const secretGrid=textElement('div','','field-grid');credentialsPanel.append(secretGrid);
    function secretField(caption,name,type='password'){const label=textElement('label','','field'),input=document.createElement('input');input.type=type;input.name=name;input.autocomplete='new-password';input.setAttribute('aria-label',caption);label.append(textElement('span',caption),input);secretGrid.append(label);return input;}
    const clientSecret=secretField('OAuth Client Secret','client_secret');clientSecret.maxLength=4096;
    const privateKey=secretField(tr('Private key (.pem file)','المفتاح الخاص (ملف .pem)'),'private_key_file','file');privateKey.accept='.pem';
    const webhookSecret=secretField('Webhook Secret (optional)','webhook_secret');webhookSecret.maxLength=4096;
    const save=textElement('button',tr('Save GitHub App settings','حفظ إعدادات تطبيق GitHub'),'button');save.type='submit';save.disabled=true;
    const setupNote=textElement('p');setupNote.setAttribute('role','status');
    const saveStatus=textElement('p');saveStatus.setAttribute('role','status');
    const connections=textElement('div');connections.id='adminGithubConnections';
    form.append(grid,setupNote,credentialsPanel,save,saveStatus);
    gatewaySettings.append(status,form,urls,configuration,database);
    const identityConfirmation=textElement('div');panel.append(heading,note,nativeCard,gatewaySettings,connection,identityConfirmation,authorize,refresh,connections);
    form.onsubmit=async event=>{
      event.preventDefault();if(save.disabled||!current())return;
      save.disabled=true;saveStatus.textContent=tr('Saving encrypted settings…','جارٍ حفظ الإعدادات مشفّرة…');
      let saved=false;
      try{
        const file=privateKey.files?.[0];if(file&&file.size>32768)throw Error(tr('PEM file exceeds 32 KB','ملف PEM يتجاوز 32 كيلوبايت'));
        const pem=file?await file.text():null;
        if(!current())return;
        const data={app_id:Number(inputs.get('app_id').value),app_slug:inputs.get('app_slug').value.trim(),client_id:inputs.get('client_id').value.trim(),client_secret:clientSecret.value||null,private_key:pem,webhook_secret:webhookSecret.value||null};
        await api('/api/admin/github-configuration',{method:'PUT',body:JSON.stringify(data)});
        saved=true;if(!current())return;
        clientSecret.value='';privateKey.value='';webhookSecret.value='';
        saveStatus.textContent=tr('Saved securely. Configuration is not a completed OAuth connection.','حُفظت الإعدادات بأمان. الحفظ وحده لا يعني نجاح ربط OAuth.');
      }catch(error){if(current())saveStatus.textContent=error.message;}
      finally{if(current())save.disabled=false;}
      if(saved&&current()){
        await loadAdminGithubAdmin();
        const result=document.getElementById('adminGithubPanel');if(result&&currentUser?.id===owner)result.append(textElement('p',tr('GitHub App settings saved securely.','حُفظت إعدادات تطبيق GitHub بأمان.')));
      }
    };
    const current=()=>currentUser?.id===owner&&['admin','owner'].includes(currentUser?.role)&&panel.isConnected;
    const showConfig=async()=>{
      try{
        const config=await api('/api/admin/github-configuration');if(!current())return;
        for(const [key,input] of inputs)input.value=String(config[key]??'');
        // Public metadata, not credentials. Never replace a saved or partially
        // configured App, and never apply TEST suggestions to another server.
        const firstTestSetup=config.source==='protected_server_environment'&&config.public_base_url?.replace(/\/+$/,'')==='https://test.opencode-gateway.codes'&&
          !config.configured&&!config.app_id&&!config.app_slug&&!config.client_id&&
          !config.secrets?.client_secret&&!config.secrets?.private_key&&!config.secrets?.webhook_secret;
        if(firstTestSetup){
          for(const [key,value] of Object.entries({app_id:5470256,app_slug:'opencode-gateway-test-diirzoro',client_id:'Iv23liGSq3yRR7okVSQJ'}))inputs.get(key).value=String(value);
          setupNote.textContent=tr('Registered platform App identifiers suggested · not saved or connected. Add its Client Secret and PEM after setting up Gateway encryption. These are not OpenCode-issued credentials.','اقتُرحت معرّفات تطبيق المنصة المسجّل · لم تُحفظ ولم يتم الربط. أضف Client Secret وملف PEM بعد إعداد تشفير Gateway. هذه ليست بيانات اعتماد صادرة عن OpenCode.');
        }
        gatewaySettings.open=!config.configured;

        save.disabled=config.editable!==true||config.settings_schema_ready!==true||config.credential_storage_ready!==true;
        saveStatus.textContent=config.settings_schema_ready!==true?tr('Apply TEST migration 0024 to enable saving.','طبّق ترحيل TEST رقم 0024 لتمكين الحفظ.'):config.credential_storage_ready!==true?tr('Gateway credential encryption is not configured. Complete server setup before saving secrets; preserve any existing key.','تشفير اعتمادات Gateway غير مُعدّ. أكمل إعداد الخادم قبل حفظ الأسرار، مع الحفاظ على أي مفتاح موجود.'):tr('Secrets are encrypted on the server. Empty fields keep existing secrets.','تُشفّر الأسرار على الخادم. الحقول الفارغة تحتفظ بالأسرار الحالية.');
        status.textContent=config.configured?tr('GitHub App configured.','تطبيق GitHub مهيأ.'):tr('GitHub App is not ready on the server.','تطبيق GitHub غير جاهز على الخادم.');
        configuration.append(textElement('p',[['OAuth Client Secret','client_secret'],['App private key','private_key'],['Webhook Secret','webhook_secret'],['Credential encryption key','encryption_key']].map(([name,key])=>name+': '+(config.secrets?.[key]?tr('Configured','موجود'):tr('Missing','ناقص'))).join(' · ')));
        if(config.missing?.length)configuration.append(textElement('p',tr('Missing server settings: ','إعدادات الخادم الناقصة: ')+config.missing.join(', ')));
        const schema=config.database;
        database.textContent=!schema?tr('Database schema has not been verified. Deploy the matching diagnostics backend.','لم يتم التحقق من مخطط قاعدة البيانات. انشر الخلفية المتوافقة للفحص.'):!schema.checked?tr('Database schema inspection is unavailable.','تعذر التحقق من مخطط قاعدة البيانات.'):
          schema.ready?tr('GitHub database schema is ready.','جداول GitHub وأعمدتها جاهزة.'):
          tr('GitHub database migration required: ','يلزم ترحيل قاعدة بيانات GitHub: ')+(schema.missing||[]).join(', ');
        if(schema?.checked&&schema.ready)database.dataset.ready='true';
        if(schema?.revisions?.length)database.textContent+=' · Alembic: '+schema.revisions.join(', ');
        if(schema&&!schema.ready)authorize.disabled=true;
      }catch(error){if(current())status.textContent=tr('Configuration unavailable: ','تعذر تحميل الإعدادات: ')+error.message;}
    };
    const showConnection=async()=>{
      try{const value=await api('/api/github/status');if(!current())return;
        connection.textContent=value.connected?tr('My connected account: ','حسابي المتصل: ')+(value.github_login||value.account_login||'GitHub'):tr('My account is not connected.','حسابي غير مرتبط.');
        identityConfirmation.replaceChildren();window.renderGithubConfirmation(identityConfirmation,value,loadAdminGithubAdmin);
        const outcome=new URLSearchParams(location.search).get('github');
        if(!value.pending&&['configuration','ownership-review','error'].includes(outcome)){
          const notice=textElement('p',outcome==='ownership-review'?tr('An older GitHub connection needs verified ownership recovery. No new account was connected.','يلزم استرداد موثّق لملكية اتصال GitHub قديم. لم يُربط أي حساب جديد.'):tr('GitHub callback could not complete. Check Gateway diagnostics and the sanitized callback log category.','تعذر استكمال العودة من GitHub. راجع تشخيص Gateway وتصنيف الخطأ الآمن في السجل.'),'api-message show');notice.setAttribute('role','alert');identityConfirmation.append(notice);
        }
        // Enabled only after both configuration and database diagnostics succeed.
        authorize.dataset.available=String(!!value.configured&&!value.connected);
      }catch(error){if(current())connection.textContent=tr('Account status unavailable: ','تعذر فحص اتصال الحساب: ')+error.message;}
    };
    const entry={owner};adminGithubLoad=entry;
    entry.promise=Promise.all([showConfig(),showConnection()]).then(async()=>{
      if(!current())return;
      authorize.disabled=authorize.dataset.available!=='true'||!database.dataset.ready;
      // This child alone is owned by the connections renderer. Never give it the
      // parent admin section: renderManagement starts by clearing its root.
      if(window.renderManagement)await window.renderManagement(connections,'connections',true);
    }).catch(error=>{if(current())connections.append(textElement('p',error.message));}).finally(()=>{if(adminGithubLoad===entry)adminGithubLoad=null;});
    return entry.promise;
  }

  function financeStatusLabel(value) {
    const labels={awaiting_payment:['Awaiting payment','بانتظار الدفع'],pending_review:['Pending review','بانتظار المراجعة'],paid:['Paid','مدفوع'],sandbox_paid:['Test payment','دفع تجريبي'],failed:['Failed','فشل'],cancelled:['Cancelled','ملغى'],rejected:['Rejected','مرفوض']};
    return labels[value]?tr(...labels[value]):statusText(value);
  }
  function financeStatusBadge(value) {
    const badge=textElement('span',financeStatusLabel(value),'finance-status');
    badge.dataset.status=value;return badge;
  }
  function financeTable(headers,label) {
    const wrap=textElement('div','','table-wrap finance-table-wrap'),table=document.createElement('table');
    table.className='finance-table';table.setAttribute('aria-label',label);
    const head=document.createElement('thead'),row=document.createElement('tr');
    for(const label of headers){const cell=textElement('th',label);cell.scope='col';row.append(cell);}
    head.append(row);const body=document.createElement('tbody');table.append(head,body);wrap.append(table);
    return {wrap,body};
  }
  async function loadAdminBilling() {
    var summary = await api('/api/admin/billing/summary');
    var box = document.getElementById('adminBillingSummary'); if (box) {
      box.replaceChildren();
      [['Subscriptions', summary.subscriptions.total], ['Trial', summary.subscriptions.trial], ['Pending payment', summary.subscriptions.pending_payment], ['Active', summary.subscriptions.active], ['Cancelled', summary.subscriptions.cancelled], ['Expired', summary.subscriptions.expired]].forEach(function (m) {
        m[0] = tr(m[0], ({'Subscriptions': 'الاشتراكات', 'Trial': 'تجريبي', 'Pending payment': 'بانتظار الدفع', 'Active': 'نشط', 'Cancelled': 'ملغى', 'Expired': 'منتهي'})[m[0]]);
        var c = textElement('article', ''); c.append(textElement('small', m[0])); var b = document.createElement('b'); b.textContent = m[1]; c.append(b); box.append(c);
      });
    }
    var subs = await api('/api/admin/subscriptions');
    var body = document.getElementById('adminSubscriptionsBody'); if (body) {
      body.replaceChildren();
      subs.forEach(function (s) { var tr3 = document.createElement('tr'); tr3.dataset.financeId=s.id;tr3.dataset.financeStatus=s.status;tr3.dataset.financeSuspended=String(Boolean(s.admin_suspended_at)); adminCells(tr3, [s.owner, s.owner_email, s.plan || tr('Not assigned', 'غير محدد'), statusText(s.status), s.started_at ? fmtDate(s.started_at) : '—', s.current_period_end ? fmtDate(s.current_period_end) : '—', s.cancelled_at ? fmtDate(s.cancelled_at) : '—']); body.append(tr3); });
    }
    var tx = await api('/api/admin/billing/transactions'); var txBox = document.getElementById('adminTransactions');
    if (txBox) {
      const view=financeTable([tr('Order','الطلب'),tr('Customer','العميل'),tr('Plan','الخطة'),tr('Payment method','وسيلة الدفع'),tr('Amount','المبلغ'),tr('Status','الحالة'),tr('Created','تاريخ الطلب'),tr('Actions','الإجراءات')],tr('Payment transactions','معاملات الدفع'));
      txBox.replaceChildren(view.wrap);
      for(const item of tx.items||[]){
        const row=document.createElement('tr');row.dataset.financeId=item.id;row.dataset.financeStatus=item.status;
        row.dataset.financeSearch=[item.id,item.email,item.plan_name,item.method_label,item.payment_reference].filter(Boolean).join(' ').toLowerCase();
        const id=textElement('td',String(item.id).slice(0,8),'finance-reference');id.title=item.id;id.dir='ltr';row.append(id);
        const customer=textElement('td',item.email||'—','finance-customer');customer.dir='auto';row.append(customer);
        row.append(textElement('td',item.plan_name||'—'),textElement('td',item.method_label||'—'));
        const amount=textElement('td',(item.currency||'')+' '+(item.amount_cents/100).toFixed(2),'finance-amount');amount.dir='ltr';row.append(amount);
        const state=document.createElement('td');state.append(financeStatusBadge(item.status));row.append(state);
        row.append(textElement('td',item.created_at?fmtDate(item.created_at):'—','finance-date'));
        const actions=document.createElement('td');actions.dataset.financeActions='';row.append(actions);view.body.append(row);
      }
    }
    var rev = document.getElementById('adminRevenue'); if (rev) {
      rev.replaceChildren();
      var totals = summary.revenue && summary.revenue.items || [];
      if (!totals.length) rev.append(textElement('p', tr('No verified payments yet.', 'لا توجد مدفوعات مؤكدة بعد.')));
      else totals.forEach(function (item) { rev.append(textElement('p', item.currency + ' ' + (item.amount_cents / 100).toFixed(2))); });
    }
  }
  function loadAdminReports() {
    const host = document.getElementById('adminPeriodReport');
    const accountId = currentUser?.id;
    const now = new Date();
    const labels = {
      customers: tr('New customers', 'العملاء الجدد'), paying_customers: tr('Paying customers', 'العملاء الذين دفعوا'),
      projects: tr('New projects', 'المشاريع الجديدة'), workspaces: tr('New workspaces', 'مساحات العمل الجديدة'),
      paid_orders: tr('Confirmed payments', 'المدفوعات المؤكدة'), revenue: tr('Confirmed revenue', 'الإيراد المؤكد')
    };
    const metrics = ['customers', 'projects', 'workspaces', 'paid_orders'];
    const formatNumber = new Intl.NumberFormat(lang);
    const formatAmount = (cents, currency) => new Intl.NumberFormat(lang, {
      minimumFractionDigits: 2, maximumFractionDigits: 2
    }).format(cents / 100) + ' ' + currency;
    const monthName = new Intl.DateTimeFormat(lang, {month: 'long', timeZone: 'UTC', calendar: 'gregory'});
    const controls = textElement('div', '', 'admin-filters');
    const mode = document.createElement('select');
    mode.add(new Option(tr('Monthly', 'شهري'), 'month'));
    mode.add(new Option(tr('Annual', 'سنوي'), 'year'));
    const year = document.createElement('input');
    year.type = 'number'; year.min = '2000'; year.max = '2099'; year.step = '1'; year.required = true;
    year.value = String(now.getUTCFullYear());
    const month = document.createElement('select');
    for (let index = 0; index < 12; index++) month.add(new Option(monthName.format(new Date(Date.UTC(2000, index, 1))), String(index + 1)));
    month.value = String(now.getUTCMonth() + 1);
    const addField = (caption, field) => {
      const label = textElement('label', caption, 'field'); label.append(field); controls.append(label); return label;
    };
    addField(tr('Report period', 'دورية التقرير'), mode);
    addField(tr('Year', 'السنة'), year);
    const monthLabel = addField(tr('Month', 'الشهر'), month);
    const show = textElement('button', tr('Show report', 'عرض التقرير'), 'button');
    const download = textElement('button', tr('Download CSV', 'تنزيل CSV'), 'button ghost');
    show.type = download.type = 'button'; controls.append(show, download);
    const status = textElement('p', '', 'admin-feedback'); status.setAttribute('role', 'status');
    const cards = textElement('div', '', 'stat-grid admin-report-cards');
    const details = textElement('div', '', 'admin-report-details');
    host.replaceChildren(controls, status, cards, details);
    let revision = 0;
    let report = null;
    const periodLabel = entry => report.month ? formatNumber.format(entry.period) :
      monthName.format(new Date(Date.UTC(report.year, entry.period - 1, 1)));
    function render(data) {
      const currencies = Object.keys(data.totals.revenue).sort();
      const revenue = currencies.map(currency => formatAmount(data.totals.revenue[currency], currency));
      for (const key of ['customers', 'paying_customers', 'projects', 'workspaces', 'paid_orders', 'revenue']) {
        const card = textElement('article', '');
        card.append(textElement('small', labels[key]));
        if (key === 'revenue') for (const amount of revenue.length ? revenue : [tr('No confirmed revenue', 'لا يوجد إيراد مؤكد')]) card.append(textElement('b', amount));
        else card.append(textElement('b', formatNumber.format(data.totals[key])));
        cards.append(card);
      }
      const section = textElement('section', '', 'admin-section');
      section.append(textElement('h2', data.month ? tr('Daily breakdown', 'التفصيل اليومي') : tr('Monthly breakdown', 'التفصيل الشهري')));
      const wrap = textElement('div', '', 'table-wrap admin-responsive-table');
      const table = document.createElement('table');
      const headings = [data.month ? tr('Day', 'اليوم') : tr('Month', 'الشهر'), ...metrics.map(key => labels[key]), ...currencies, tr('Actions','الإجراءات')];
      const header = table.createTHead().insertRow();
      for (const caption of headings) { const th = textElement('th', caption); th.scope = 'col'; header.append(th); }
      const body = table.createTBody();
      for (const entry of data.rows) {
        const row = body.insertRow();
        adminCells(row, [periodLabel(entry), ...metrics.map(key => formatNumber.format(entry[key])),
          ...currencies.map(currency => formatAmount(entry.revenue[currency] ?? 0, currency))]);
        const actions=row.insertCell();actions.append(window.adminRecordAction('icon-eye',tr('Review period','مراجعة الفترة'),()=>
          window.openAdminRecordReview(periodLabel(entry),[...metrics.map(key=>[labels[key],formatNumber.format(entry[key])]),
            ...currencies.map(currency=>[labels.revenue+' · '+currency,formatAmount(entry.revenue[currency]??0,currency)])])));
        [...row.cells].forEach((cell, index) => { cell.dataset.label = headings[index]; });
      }
      wrap.append(table); section.append(wrap); details.append(section);
    }
    async function load() {
      const request = ++revision;
      monthLabel.hidden = mode.value === 'year';
      report = null; download.disabled = true; cards.replaceChildren(); details.replaceChildren();
      if (!year.reportValidity()) { status.textContent = ''; return; }
      status.textContent = tr('Loading period report…', 'جارٍ تحميل تقرير الفترة…');
      const params = new URLSearchParams({year: year.value});
      if (!monthLabel.hidden) params.set('month', month.value);
      const isCurrent = () => request === revision && host.contains(controls) && currentUser?.id === accountId;
      try {
        const data = await api('/api/admin/reports/period?' + params, {cache: 'no-store'});
        if (!isCurrent()) return;
        report = data; render(data); download.disabled = false;
        const period = data.month ? monthName.format(new Date(Date.UTC(data.year, data.month - 1, 1))) + ' ' + data.year : String(data.year);
        status.textContent = period + ' · ' + tr('UTC · Revenue by confirmed payment date', 'UTC · الإيراد بحسب تاريخ تأكيد الدفع');
      } catch {
        if (isCurrent()) status.textContent = tr('Could not load the report. Try again.', 'تعذّر تحميل التقرير. حاول مجددًا.');
      }
    }
    download.onclick = () => {
      if (!report) return;
      const currencies = Object.keys(report.totals.revenue).sort();
      const quote = value => {
        const text = String(value);
        return '"' + (/^[=+@-]/.test(text) ? "'" + text : text).replaceAll('"', '""') + '"';
      };
      const rows = [[tr('Date', 'التاريخ'), ...metrics.map(key => labels[key]), ...currencies], ...report.rows.map(entry => [
        report.year + '-' + (report.month ? String(report.month).padStart(2, '0') + '-' : '') + String(entry.period).padStart(2, '0'),
        ...metrics.map(key => entry[key]), ...currencies.map(currency => ((entry.revenue[currency] ?? 0) / 100).toFixed(2))
      ])];
      const url = URL.createObjectURL(new Blob(['\ufeff' + rows.map(row => row.map(quote).join(',')).join('\r\n')], {type: 'text/csv;charset=utf-8'}));
      const link = document.createElement('a'); link.href = url;
      link.download = 'gateway-report-' + report.year + (report.month ? '-' + String(report.month).padStart(2, '0') : '') + '.csv';
      link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    show.onclick = mode.onchange = month.onchange = year.onchange = load;
    return load();
  }
  async function loadAdminHealth() {
    const panel = document.getElementById('adminHealthPanel');
    const owner = currentUser?.id;
    const refresh = textElement('button', tr('Refresh status', 'تحديث الحالة'), 'button ghost');
    const grid = textElement('div', '', 'stat-grid admin-report-cards');
    refresh.type = 'button'; panel.replaceChildren(refresh, grid);
    async function load() {
      refresh.disabled = true;
      grid.replaceChildren(textElement('p', tr('Checking…', 'جارٍ التحقق…')));
      const [gateway, runtime] = await Promise.allSettled([api('/api/health', {cache: 'no-store'}), api('/api/opencode/status', {cache: 'no-store'})]);
      const service = runtime.status === 'fulfilled' ? runtime.value : null;
      let native = null;
      if (service?.runtime_mode === 'native-live') {
        try {
          const response = await fetch('/native-direct/api/health', {cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(5000)});
          if (response.ok) native = await response.json();
        } catch { /* The native check stays unverified when there is no health response. */ }
      }
      if (!panel.contains(grid) || currentUser?.id !== owner) return;
      const unavailable = tr('Unavailable', 'تعذّر الوصول');
      const metrics = [
        [tr('Gateway API', 'واجهة البوابة'), gateway.status === 'fulfilled' && gateway.value.status === 'ok' ? tr('Responding', 'تستجيب') : unavailable],
        [tr('Runtime mode', 'وضع التشغيل'), service?.runtime_mode === 'disabled' ? tr('Disabled', 'معطّل') : service?.runtime_mode || unavailable],
        [tr('Runtime health', 'صحة المحرك'), native?.service === 'pi-central' && native.status === 'ready' || service?.healthy === true ? tr('Healthy', 'سليم') : service?.healthy === false ? tr('Unhealthy', 'غير سليم') : service ? tr('Unverified', 'غير متحققة') : unavailable]
      ];
      grid.replaceChildren(...metrics.map(([label, value]) => {
        const card = textElement('article', ''); card.append(textElement('small', label), textElement('b', value)); return card;
      }));
      refresh.disabled = false;
    }
    refresh.onclick = load;
    await load();
  }
  async function loadAdminTrial() {
    var panel = document.getElementById('adminTrialPanel'); if (!panel) return;
    try { var o = await api('/api/admin/overview'); panel.replaceChildren(textElement('p', 'Trial users: ' + o.users.trial_active + ' · Expired: ' + o.users.trial_expired + ' · Active users: ' + o.users.active), textElement('p', 'Editing the default trial length is not available yet.')); }
    catch (error) { panel.replaceChildren(textElement('p', error.message)); }
  }

  async function loadAdminAccount() {
    var box = document.getElementById('adminAccountPanel'); if (!box) return;
    var user = await api('/api/profile');
    box.replaceChildren();
    [['#icon-user', tr('Username', 'اسم المستخدم'), user.username], ['#icon-file', tr('Email', 'البريد'), user.email], ['#icon-shield', tr('Role', 'الدور'), user.role], ['#icon-clock', tr('Trial', 'التجربة'), (typeof user.trial_remaining_days === 'number' ? user.trial_remaining_days + ' ' + tr('days remaining', 'يوم متبقٍ') : '—')]].forEach(function (r) { var c = listCard(r[0], r[1], r[2]); box.append(c); });
  }

  var ADMIN_LOADERS = { overview: loadAdminOverview, projects: loadAdminProjects, workspaces: loadAdminWorkspaces, users: loadAdminUsersData, plans: gridPlans, billing: loadAdminBilling, reports: loadAdminReports, audit: async function () {}, health: loadAdminHealth, policy: loadAdminPolicy, github: loadAdminGithubAdmin, email: async function(){ if(window.gatewayLoadServiceCenter) await window.gatewayLoadServiceCenter(); }, trial: loadAdminTrial, settings: async function () {}, security: async function () {}, account: loadAdminAccount };

  function setAdminView(name) {
    if (!['overview','projects','workspaces','users','plans','billing','reports','audit','health','policy','github','email','trial','settings','security','account','homepage','libraries'].includes(name)) name='overview';
    adminView = name;
    if(currentUser?.id)try{sessionStorage.setItem('og-current-admin-panel:'+currentUser.id,name);}catch{}
    document.querySelectorAll('#adminNav [data-admin-view]').forEach(function (b) { b.classList.toggle('active', b.dataset.adminView === name); });
    document.querySelectorAll('#adminPage [data-admin-panel]').forEach(function (p) { p.classList.toggle('active', p.dataset.adminPanel === name); });
    var loader = ADMIN_LOADERS[name];
    if (loader) return loader();
  }

  window.openGithubConnectionPanel=()=>['admin','owner'].includes(currentUser?.role)?setAdminView('github'):window.openConnections?.('github');

  document.querySelectorAll('[data-admin-view]').forEach(function (button) {
    button.onclick = function () { setAdminView(button.dataset.adminView).catch(function (e) { toast(e.message); }); };
  });

  loadAdminUsers = async function () { await setAdminView(adminView || 'overview'); };
  window.restoreSavedAdminPanel=async function(saved){
    if(!admin()||!currentUser?.id)return;
    let view=saved||'overview';
    if(!saved)try{view=sessionStorage.getItem('og-current-admin-panel:'+currentUser.id)||'overview';}catch{}
    if(view!=='overview')await setAdminView(view);
  };

  async function connectProviderCredential() {
    if (!activeWorkspace) { toast('Open a workspace first'); return; }
    var providerId = await window.requestInput('Provider id (for example openai or anthropic)');
    if (!providerId) return;
    var apiKey = await window.requestInput('API key. It is sent to the server only and never kept in the browser.','','password');
    if (!apiKey) return;
    try {
      var result = await api('/api/workspaces/' + activeWorkspace.id + '/providers/' + encodeURIComponent(providerId) + '/credentials', { method: 'POST', body: JSON.stringify({ api_key: apiKey }) });
      toast('Connected ' + result.provider_id + ' · key ending ' + result.last4);
    } catch (error) { toast(error.message); }
  }

  function ensureProviderButton() {
    if(window.workspaceFirstEnabled)return;
    var runtimeStatus = document.getElementById('runtimeStatus');
    if (!runtimeStatus || document.getElementById('manageProviders')) return;
    var button = textElement('button', tr('Connect AI provider','ربط مزوّد الذكاء'), 'button ghost small');
    button.id = 'manageProviders';
    button.type = 'button';
    button.onclick = connectProviderCredential;
    runtimeStatus.parentNode.insertBefore(button, runtimeStatus.nextSibling);
  }

  // --- Phase 1: real pricing, trial dates, admin plans/policy, chat controls ---
  function money(cents) { return '$' + (cents / 100).toFixed(cents % 100 ? 2 : 0); }

  function planDurationLabel(days) {
    if (lang === 'ar') {
      if (days === 30) return 'شهريًا';
      if (days === 60) return 'كل شهرين';
      if (days === 90) return 'كل ثلاثة أشهر';
      if (days === 365) return 'سنويًا';
      return 'لـ ' + days + ' يومًا';
    }
    if (days === 30) return 'per month';
    if (days === 60) return 'every 2 months';
    if (days === 90) return 'every 3 months';
    if (days === 365) return 'per year';
    return 'for ' + days + ' days';
  }

  function planDisplayName(plan) {
    return plan.name;
  }
  function planDisplayTerm(plan) {
    return (plan.storage_mb||50)+' MB · '+planDurationLabel(plan.duration_days);
  }
  function planDescription(plan) {
    return tr(plan.description_en, plan.description_ar) || tr(plan.description_ar, plan.description_en) ||
      tr('Local and GitHub combined · one account quota', 'المشاريع المحلية وGitHub معًا · حصة واحدة للحساب');
  }
  function platformOnlyNote(){
    return tr('Gateway platform access, free available services and ONE shared quota for local + GitHub projects. AI subscriptions, paid models, API keys and tokens are NOT included: connect your own AI provider.',
      'الاشتراك لاستخدام منصة OpenCode Gateway وخدماتها المجانية المتاحة، وبحصة واحدة للمشاريع المحلية وGitHub. لا يشمل اشتراكات الذكاء الاصطناعي أو النماذج المدفوعة أو مفاتيح API؛ يربط العميل مزوّديه بنفسه.');
  }
  window.planDisplayName = planDisplayName;
  window.planDisplayTerm = planDisplayTerm;
  window.planDisplayPrice = function (plan) { return money(plan.price_cents); };

  function platformCardNote() {
    return tr('Platform subscription only · AI models/APIs not included · connect your own keys.',
      'اشتراك المنصة فقط · نماذج وAPI غير مشمولة · أضف مفاتيحك الخاصة.');
  }

  async function renderPricing() {
    var cards = document.getElementById('pricingCards');
    if (!cards) return;
    try {
      var plans = await api('/api/plans', { cache: 'no-store' });
      cards.replaceChildren();
      var free=textElement('div','','price-card');
      free.append(textElement('b','$0'),textElement('span',tr('Free trial · 50 MB','تجربة مجانية · 50 ميجابايت')),
        textElement('small',tr('One 30-day trial · local + GitHub storage combined','تجربة واحدة لمدة 30 يومًا · المحلي وGitHub بحصة موحدة')),
        textElement('small',platformCardNote()));
      cards.append(free);
      var parts = [];
      plans.forEach(function (plan) {
        var duration = plan.durationLabel || planDurationLabel(plan.duration_days);
        var main = planDisplayName(plan);
        var sub = planDisplayTerm(plan);
        var card = textElement('div', '', 'price-card');
        card.append(textElement('b', money(plan.price_cents)));
        card.append(textElement('span', main));
        card.append(textElement('small', sub));
        card.append(textElement('small',planDescription(plan)));
        card.append(textElement('small',platformCardNote()));
        var choose=textElement('button',tr('Subscribe','اشترك'),'button small');choose.type='button';choose.dataset.planId=plan.id;choose.onclick=async function(){window.pendingCheckoutPlan=plan.id;if(currentUser){await window.openClientView('billing');await window.beginCheckout(plan.id);}else await page('authPage');};card.append(choose);
        cards.append(card);
        parts.push(money(plan.price_cents) + ' · ' + main);
      });
      var disclaimer=document.getElementById('pricingDisclaimer');
      if (!disclaimer) {
        disclaimer=textElement('p','','pricing-disclaimer');
        disclaimer.id='pricingDisclaimer';
        cards.after(disclaimer);
      }
      disclaimer.textContent=platformOnlyNote();
      var summary = document.getElementById('pricingSummary');
      if (summary && parts.length) summary.textContent = parts.join(' · ');
      if (summary && !parts.length) summary.textContent = tr('No active offers are available right now.', 'لا توجد عروض نشطة حاليًا.');
    } catch (error) {
      cards.replaceChildren();
      var summary = document.getElementById('pricingSummary');
      if (summary) summary.textContent = tr('Offers are temporarily unavailable. Please refresh shortly.', 'العروض غير متاحة مؤقتًا. حدّث الصفحة بعد قليل.');
    }
  }

  renderProfile = function (user) {
    currentUser = user; updateNavigation();
    window.authSession?.start();
    var statusEl = document.getElementById('profileStatus'); if (statusEl) statusEl.textContent = (lang === 'ar' ? ({ active: 'نشط', suspended: 'موقوف' }[user.status] || user.status) : user.status);
    var trialEl = document.getElementById('profileTrial'); if (trialEl) trialEl.textContent = (typeof user.trial_remaining_days === 'number') ? (user.trial_remaining_days + ' trial days remaining') : '—';
    var dates = document.getElementById('profileTrialDates');
    if (dates) dates.textContent = 'Trial ' + new Date(user.trial_started_at).toLocaleDateString('en-GB') + ' → ends ' + new Date(user.trial_ends_at).toLocaleDateString('en-GB');
    for (const [id, text] of Object.entries({ profileUsername: user.username, profileEmail: user.email, profilePhone: user.phone, profileLocation: [user.country, user.region, user.city, user.postal_code].filter(Boolean).join(' · '), profilePreferences: user.preferred_language + ' · ' + user.preferred_theme })) {
      var el = document.getElementById(id);
      if (!el) continue;
      if (el.firstChild) el.firstChild.textContent = text; else el.textContent = text;
    }
    // Browser App Shell preferences survive login, profile reads and session restoration.
    applyPrefs();
  };

  var planForm = document.getElementById('adminPlanForm');
  if (planForm) planForm.onsubmit = async function (event) {
    event.preventDefault();
    try {
      await api('/api/admin/plans', { method: 'POST', body: JSON.stringify({ code: value('planCode'), name: value('planName'), price_cents: Number(value('planPrice')), currency: 'USD', duration_days: Number(value('planDays')), storage_mb: Number(value('planStorage')), description_ar: value('planDescriptionAr'), description_en: value('planDescriptionEn'), active: true, sort_order: 90 }) });
      apiMessage('adminPlanMessage', 'Plan created'); planForm.reset(); await gridPlans(); await renderPricing();
    } catch (error) { apiMessage('adminPlanMessage', error.message, true); }
  };

  const policyStyle=document.createElement('style');policyStyle.textContent=`
  .native-policy-console{display:grid;gap:12px}.native-policy-console .manage-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
  .native-policy-console input[type=search]{flex:1;min-width:180px;padding:9px 12px;border:1px solid var(--line);border-radius:10px;background:var(--panel);color:var(--text)}
  .policy-provider-row{display:flex;align-items:center;gap:12px;padding:10px 0;border-block-end:1px solid var(--line);flex-wrap:wrap}
  .policy-provider-identity{flex:1;min-width:150px;display:grid;gap:3px}.policy-provider-identity small{color:var(--muted)}
  .policy-model-editor{border:1px solid var(--line);border-radius:12px;padding:14px}.policy-model-list{display:grid;gap:6px;margin-block:10px}
  .policy-model-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:7px;background:var(--control-fill);border-radius:8px}.policy-model-row small{color:var(--muted);overflow-wrap:anywhere}
  `;document.head.append(policyStyle);
  var policyVisibilityRevision=0;
  async function loadAdminPolicy() {
    // Policy form remains intact. Provider linking and model selection live in
    // ONE shared management component for admins and customers.
    const policy=await api('/api/admin/policy');
    document.getElementById('policyProviders').value=(policy.allowed_providers||[]).join(', ');
    document.getElementById('policyModels').value=(policy.allowed_models||[]).join(', ');
    document.getElementById('policyTools').value=(policy.allowed_tools||[]).join(', ');
    document.getElementById('policyApproval').checked=!!policy.require_tool_approval;
    document.getElementById('policyBudgetAnalysis').checked=policy.budget_modes?.analysis===true;
    document.getElementById('policyBudgetExecution').checked=policy.budget_modes?.execution===true;
    document.getElementById('adminCatalogVisibility')?.remove();
  }

  var policyForm = document.getElementById('adminPolicyForm');
  if (policyForm) policyForm.onsubmit = async function (event) {
    event.preventDefault();
    var split = function (id) { return value(id).split(',').map(function (x) { return x.trim(); }).filter(Boolean); };
    try {
      await api('/api/admin/policy', { method: 'PUT', body: JSON.stringify({ allowed_providers: split('policyProviders'), allowed_models: split('policyModels'), allowed_tools: split('policyTools'), require_tool_approval: document.getElementById('policyApproval').checked,
        budget_modes: {
          analysis: document.getElementById('policyBudgetAnalysis').checked,
          execution: document.getElementById('policyBudgetExecution').checked
        } }) });
      apiMessage('adminPolicyMessage', 'Policy saved');
    } catch (error) { apiMessage('adminPolicyMessage', error.message, true); }
  };

  function openToolsPanel() {
    var existing = document.getElementById('toolsPanel');
    if (existing) { existing.remove(); return; }
    var panel = textElement('div', '', 'tools-panel'); panel.id = 'toolsPanel';
    panel.append(textElement('strong', 'OpenCode settings and tools'));
    panel.append(textElement('p', 'Provider and model are chosen beside the input. Sensitive commands always ask for approval; nothing runs from this panel.'));
    var runtime = textElement('div', '', '');
    api('/api/opencode/status').then(function (s) { runtime.textContent = 'Runtime mode: ' + s.runtime_mode + ' · healthy: ' + (s.healthy ? 'yes' : 'no'); }).catch(function () { runtime.textContent = 'Runtime status unavailable'; });
    var policyLine = textElement('div', '', '');
    if (activeWorkspace) {
      api('/api/workspaces/' + activeWorkspace.id + '/providers').then(function (list) {
        var names = list.map(function (p) { return p.name; });
        var connected = list.filter(function (p) { return p.connected; }).map(function (p) { return p.name; });
        policyLine.textContent = 'Available providers: ' + (names.join(', ') || 'none') + ' · Connected: ' + (connected.join(', ') || 'none') + ' · Admin policy controls what is available.';
      }).catch(function () { policyLine.textContent = 'Open a workspace to see provider availability.'; });
    } else {
      policyLine.textContent = 'Open a workspace to see provider availability.';
    }
    panel.append(runtime); panel.append(policyLine);
    var anchor = document.getElementById('agentFeed');
    if (anchor) anchor.parentNode.insertBefore(panel, anchor.nextSibling);
  }

  function wireChatControls() {
    var gh = document.getElementById('chatGithub');
    if (gh) gh.onclick = async function () {
      try {
        var status = await api('/api/github/status');
        toast(status.connected ? ('GitHub connected as ' + (status.account_login || '')) : (status.configured ? 'GitHub is not connected yet. Open Account to connect.' : 'GitHub integration is not configured.'));
      } catch (error) { toast(error.message); }
    };
    var tools = document.getElementById('openTools');
    if (tools) tools.onclick = openToolsPanel;
  }

  Object.assign(copy.en, {
    budgetPolicyAnalysis: 'Enable budgeted analysis',
    budgetPolicyExecution: 'Enable budgeted execution'
  });
  Object.assign(copy.ar, {
    budgetPolicyAnalysis: 'إتاحة التحليل بميزانية',
    budgetPolicyExecution: 'إتاحة التنفيذ بميزانية'
  });
  Object.assign(copy.en, { clientNavTitle: 'Client', clientDashboard: 'Dashboard', clientProjects: 'Projects', clientSessions: 'Sessions', clientAi: 'OpenCode', clientAccount: 'Account / Profile', clientDashboardLead: 'Your trial, connections, projects and recent activity in one place.', clientRecentLabel: 'RECENT', clientRecentProjects: 'Projects and workspaces', adminNavTitle: 'Administration', adminConsole: 'Admin Console', adminOverview: 'Overview', adminUsers: 'Users', adminProjects: 'Projects', adminWorkspaces: 'Workspaces', adminSessions: 'Sessions', adminPlans: 'Plans & Offers', adminPolicy: 'AI / OpenCode Policy', adminGithub: 'GitHub', adminAudit: 'Audit / Activity', adminSettings: 'Platform Settings', adminPersonal: 'Personal account', adminOverviewLead: 'Real backend metrics only. Metrics without a real query show "Not available yet".', adminPlatformStatus: 'PLATFORM STATUS', adminIntegrations: 'Integrations', adminUsersLead: 'Real account records. Role, status and trial changes call the admin API.', adminActions: 'Actions', adminProjectsLead: 'Metadata only. Customer source code is never shown here.', adminWorkspacesLead: 'Real workspace metadata. The physical path is never exposed.', adminSessionsLead: 'Real OpenCode conversation metadata.', adminPlansLead: 'Published offers are read by the public landing page through the plans API.', adminPolicyLead: 'These settings persist and limit what clients can select. User API keys and OAuth credentials are never shown here.', adminBilling: 'Billing / Subscriptions', adminReports: 'Reports', adminHealth: 'Platform Logs / Health', adminGithubSettings: 'GitHub Integration Settings', adminTrial: 'Trial / Entitlement Settings', adminSecurity: 'Security', clientRecentSessionsTitle: 'Recent sessions', clientProjectsLead: 'Your projects and workspaces.', clientSessionsLead: 'Workspaces and their OpenCode sessions.', clientAiLead: 'Runtime, provider and tool status for your workspaces.', clientGithubLead: 'Connect your GitHub account, then choose a repository and branch.', clientBillingLead: "Your own subscription only. Other customers' billing is never shown here.", clientPlansTitle: 'Plans & offers', clientCancel: 'Cancel subscription', clientReactivate: 'Reactivate', clientRenew: 'Renew subscription', clientInvoicesTitle: 'Invoices & payments', clientAccountLead: 'Personal details and preferences.', clientPersonalInfo: 'Personal information', clientUsername: 'Username', clientEmail: 'Email', clientPhone: 'Phone', clientLocation: 'Location / postal code', clientPreferences: 'Language / theme', clientSecurityNote: 'Use Password & security to change your password, revoke sign-ins, or suspend your account.', clientSecurityLead: 'Session and account security.', clientSecurity: 'Password & Security', clientDashboardBadge: 'CLIENT DASHBOARD', adminConsoleBadge: 'ADMIN CONSOLE', adminBillingLead: 'Business finance view, separate from the client billing page.', adminReportsLead: 'Real platform counts. Revenue appears only when backed by real payment data.', aUsername: 'Username', aEmail: 'Email', aRole: 'Role', aStatus: 'Status', aTrialRemaining: 'Trial remaining', aTrialEnd: 'Trial end', aPlan: 'Plan', aLastLogin: 'Last login', aCreated: 'Created', aProjectsWorkspaces: 'Projects / Workspaces', aCode: 'Code', aName: 'Name', aPrice: 'Price (USD)', aDays: 'Duration', aActive: 'Active', aAddPlan: 'Add plan', aStorage: 'Storage (MiB)', aPlanDescriptionAr: 'Arabic plan description', aPlanDescriptionEn: 'English plan description', aSubscriptionsSmall: 'SUBSCRIPTIONS', aSubsTitle: 'Subscriptions across users', aOwner: 'Owner', aStarted: 'Started', aPeriodEnd: 'Period end', aCancelled: 'Cancelled', aTransactionsSmall: 'TRANSACTIONS', aTransactions: 'Payment transactions', aRevenueSmall: 'REVENUE', aRevenue: 'Revenue', aNay: 'Not available yet.', aAuditLogging: 'Audit logging is not available yet.', aHealthLead: 'Runtime health from the real backend.', aLoading: 'Loading…', aEnabledProviders: 'Enabled providers (comma separated)', aAllowedModels: 'Allowed models (comma separated)', aEnabledTools: 'Enabled tools / capabilities (comma separated)', aRequireApproval: 'Require approval before running tools', aSavePolicy: 'Save policy', aGithubLead: 'GitHub App configuration, database readiness, and account connections.', aLoadingStatus: 'Loading status…', aTrialLead: 'Trial entitlement overview. Editing trial defaults is not available yet.', aPlatformSettings: 'Platform settings are not available yet.', aAdminSecurityNotAvail: 'Admin security settings are not available yet.', aPersonalLead: 'Your own account. Administrative controls are on the other pages.' });
  Object.assign(copy.ar, { clientNavTitle: 'العميل', clientDashboard: 'لوحة المعلومات', clientProjects: 'المشاريع', clientSessions: 'الجلسات', clientAi: 'OpenCode', clientAccount: 'الحساب / الملف', clientDashboardLead: 'تجربتك واتصالاتك ومشاريعك ونشاطك الأخير في مكان واحد.', clientRecentLabel: 'الأحدث', clientRecentProjects: 'المشاريع ومساحات العمل', adminNavTitle: 'الإدارة', adminConsole: 'لوحة الإدارة', adminOverview: 'نظرة عامة', adminUsers: 'المستخدمون', adminProjects: 'المشاريع', adminWorkspaces: 'مساحات العمل', adminSessions: 'الجلسات', adminPlans: 'الخطط والعروض', adminPolicy: 'سياسة الذكاء / OpenCode', adminGithub: 'GitHub', adminAudit: 'التدقيق / النشاط', adminSettings: 'إعدادات المنصة', adminPersonal: 'الحساب الشخصي', adminOverviewLead: 'مؤشرات حقيقية فقط. ما لا يوجد له استعلام حقيقي يظهر "غير متاح بعد".', adminPlatformStatus: 'حالة المنصة', adminIntegrations: 'التكاملات', adminUsersLead: 'سجلات حقيقية. تغيير الدور والحالة والتجربة يستدعي واجهة الإدارة.', adminActions: 'إجراءات', adminProjectsLead: 'بيانات وصفية فقط. لا يظهر كود العميل هنا.', adminWorkspacesLead: 'بيانات مساحة العمل الحقيقية. لا يُكشف المسار الفيزيائي.', adminSessionsLead: 'بيانات محادثات OpenCode الحقيقية.', adminPlansLead: 'تُقرأ العروض المنشورة في صفحة الهبوط عبر واجهة الخطط.', adminPolicyLead: 'تُحفظ هذه الإعدادات وتحدّ من اختيارات العملاء. لا تظهر مفاتيح المستخدمين أو رموز OAuth هنا.', adminBilling: 'الفوترة / الاشتراكات', adminReports: 'التقارير', adminHealth: 'سجلات المنصة / الحالة', adminGithubSettings: 'إعدادات تكامل GitHub', adminTrial: 'إعدادات التجربة / الاستحقاق', adminSecurity: 'الأمان', clientRecentSessionsTitle: 'الجلسات الأخيرة', clientProjectsLead: 'مشاريعك ومساحات العمل.', clientSessionsLead: 'مساحات العمل وجلسات OpenCode الخاصة بها.', clientAiLead: 'حالة وقت التشغيل والمزوّد والأدوات لمساحات عملك.', clientGithubLead: 'حالة الاتصال. التدفق الحقيقي للترخيص مرحلة لاحقة.', clientBillingLead: 'اشتراكك فقط. لا تظهر فوترة العملاء الآخرين هنا.', clientPlansTitle: 'الخطط والعروض', clientCancel: 'إلغاء الاشتراك', clientReactivate: 'إعادة التفعيل', clientRenew: 'تجديد الاشتراك', clientInvoicesTitle: 'الفواتير والمدفوعات', clientAccountLead: 'بياناتك وتفضيلاتك. لوحة المعلومات صفحة منفصلة.', clientPersonalInfo: 'المعلومات الشخصية', clientUsername: 'اسم المستخدم', clientEmail: 'البريد الإلكتروني', clientPhone: 'الهاتف', clientLocation: 'الموقع / الرمز البريدي', clientPreferences: 'اللغة / المظهر', clientSecurityNote: 'تغيير كلمة المرور وإدارة الأجهزة غير متاحين بعد. جلستك تستخدم ملف تعريف ارتباط HttpOnly وSameSite=Strict.', clientSecurityLead: 'أمان الجلسة والحساب.', clientSecurity: 'كلمة المرور والأمان', clientDashboardBadge: 'لوحة العميل', adminConsoleBadge: 'لوحة الإدارة', adminBillingLead: 'عرض مالي للعمل، منفصل عن صفحة فوترة العميل.', adminReportsLead: 'مؤشرات المنصة الحقيقية. تظهر الإيرادات فقط عند توفر بيانات دفع حقيقية.', aUsername: 'اسم المستخدم', aEmail: 'البريد الإلكتروني', aRole: 'الدور', aStatus: 'الحالة', aTrialRemaining: 'المتبقي من التجربة', aTrialEnd: 'نهاية التجربة', aPlan: 'الخطة', aLastLogin: 'آخر دخول', aCreated: 'تاريخ الإنشاء', aProjectsWorkspaces: 'المشاريع / مساحات العمل', aCode: 'الرمز', aName: 'الاسم', aPrice: 'السعر (سنتات)', aDays: 'الأيام', aActive: 'نشط', aAddPlan: 'إضافة خطة', aStorage: 'التخزين (MiB)', aPlanDescriptionAr: 'وصف الخطة بالعربية', aPlanDescriptionEn: 'وصف الخطة بالإنجليزية', aSubscriptionsSmall: 'الاشتراكات', aSubsTitle: 'الاشتراكات عبر المستخدمين', aOwner: 'المالك', aStarted: 'البدء', aPeriodEnd: 'نهاية الفترة', aCancelled: 'ملغى', aTransactionsSmall: 'المعاملات', aTransactions: 'معاملات الدفع', aRevenueSmall: 'الإيرادات', aRevenue: 'الإيرادات', aNay: 'غير متاح بعد.', aAuditLogging: 'سجل التدقيق غير متاح بعد.', aHealthLead: 'حالة وقت التشغيل من الخلفية الحقيقية.', aLoading: 'جارٍ التحميل…', aEnabledProviders: 'المزوّدون المفعّلون (مفصولة بفواصل)', aAllowedModels: 'النماذج المسموحة (مفصولة بفواصل)', aEnabledTools: 'الأدوات المفعّلة (مفصولة بفواصل)', aRequireApproval: 'تتطلب الموافقة قبل تشغيل الأدوات', aSavePolicy: 'حفظ السياسة', aGithubLead: 'إعداد تطبيق GitHub وجاهزية قاعدة البيانات واتصالات الحسابات.', aLoadingStatus: 'جارٍ تحميل الحالة…', aTrialLead: 'نظرة عامة على استحقاق التجربة. تعديل مدة التجربة الافتراضية غير متاح بعد.', aPlatformSettings: 'إعدادات المنصة غير متاحة بعد.', aAdminSecurityNotAvail: 'إعدادات أمان الإدارة غير متاحة بعد.', aPersonalLead: 'حسابك الخاص. عناصر التحكم الإدارية في الصفحات الأخرى.' });
  applyPrefs();

  // Re-render the active surface after a language switch so dynamic panels match the shell.
  $$('#langBtn,.lang-mirror').forEach(function (el) {
    el.onclick = async function () {
      lang = lang === 'ar' ? 'en' : 'ar';
      applyPrefs();
      try {
        if (currentUser && (currentUser.role === 'admin' || currentUser.role === 'owner')) await setAdminView(adminView || 'overview');
        else if (currentUser && !document.querySelector('#workspacePage.active')) await setClientView(clientView || 'dashboard');
        else renderPricing();
      } catch (error) { toast(error.message); }
      savePrefs();
    };
  });

  var adminLogout = document.getElementById('adminLogoutButton');
  if (adminLogout) adminLogout.onclick = () => window.logoutSession().catch(error=>toast(error.message));

  wireChatControls();
  // Landing pricing is loaded when that page becomes visible, after auth routing.

  // --- Routing: after auth, customer -> workspace; admin/owner -> Admin Console ---
  protectedPages.add('clientPage');
  function homeFor(user) { return (user && (user.role === 'admin' || user.role === 'owner')) ? 'adminPage' : 'workspaceHomePage'; }
  async function routeHome() { clientView='dashboard'; adminView='overview'; if(!['admin','owner'].includes(currentUser?.role)&&window.openClientWorkspace)await window.openClientWorkspace();else await page(homeFor(currentUser));if(!['admin','owner'].includes(currentUser?.role)&&window.pendingCheckoutPlan){const plan=window.pendingCheckoutPlan;window.pendingCheckoutPlan=null;await window.openClientView('billing');await window.beginCheckout(plan);} }
  var _pageImpl = page;
  page = async function (id) {
    if (['admin','owner'].includes(currentUser?.role) && ['workspaceHomePage','connectionsPage','clientPage','accountPage','billingPage','workspacePage','onboarding'].includes(id)) id='adminPage';
    if (id === 'accountPage') { clientView = 'account'; id = 'clientPage'; }
    else if (id === 'billingPage') { clientView = 'billing'; id = 'clientPage'; }
    await _pageImpl(id);
    if (id === 'clientPage' && currentUser && document.querySelector('#clientPage.active')) { try { await setClientView(clientView || 'dashboard'); } catch (error) { toast(error.message); } }
  };

  // --- Client Dashboard (separate from Account/Profile) ---
  var clientView = 'dashboard';
  function clientCard(label, value, hint) {
    var card = textElement('article', '');
    card.append(textElement('small', label));
    card.append(textElement('h3', value));
    if (hint) card.append(textElement('p', hint));
    return card;
  }
  function projectCard(project) {
    var card = textElement('div', '', 'project-card');
    card.append(textElement('strong', project.name + ' · ' + project.source_type));
    if (project.remote_url) card.append(textElement('small', project.remote_url + ' · ' + (project.remote_branch || '')));
    (project.workspaces || []).forEach(function (workspace) {
      var b = textElement('button', 'Open · ' + workspace.status + ' · ' + workspace.session_count + ' session(s)', 'button ghost small');
      b.onclick = function () { openWorkspace(project, workspace); };
      card.append(b);
    });
    if (!(project.workspaces || []).length) card.append(textElement('small', 'No workspace yet'));
    var tools = textElement('div', '', 'admin-row-actions');
    var rename = textElement('button', 'Rename', 'button ghost small');
    rename.onclick = async function () {
      var name = await window.requestInput('Rename project', project.name);
      if (name === null) return; name = name.trim(); if (!name) return;
      try { await api('/api/projects/' + project.id, { method: 'PATCH', body: JSON.stringify({ name: name }) }); toast('Project renamed'); await setClientView(clientView); }
      catch (error) { toast(error.message); }
    };
    var archive = textElement('button', 'Archive', 'button ghost small');
    archive.onclick = async function () {
      if (!await window.confirmAction('Archive "' + project.name + '"? It is hidden from your dashboard but files are preserved.')) return;
      try { await api('/api/projects/' + project.id + '/archive', { method: 'POST' }); toast('Project archived'); await setClientView(clientView); }
      catch (error) { toast(error.message); }
    };
    tools.append(rename); tools.append(archive); card.append(tools);
    return card;
  }
  function renderClientSummary(data) {
    var box = document.getElementById('clientSummary'); if (!box) return;
    box.replaceChildren();
    var p = data.profile || {}, github = data.github || {}, runtime = data.runtime || {}, access = data.access || {};
    box.append(clientCard('Account status', p.status || '—', p.plan ? ('Plan: ' + p.plan) : 'No plan assigned'));
    box.append(clientCard(access.kind === 'subscription' ? 'Subscription' : 'Core trial', typeof access.remaining_days === 'number' ? access.remaining_days + ' days remaining' : '—', 'Ends ' + fmtDate(access.ends_at)));
    box.append(clientCard('GitHub', github.connected ? 'Connected' : 'Not connected', github.connected ? (github.account_login || '') : (github.configured ? 'Ready to connect' : 'GitHub App not configured')));
    box.append(clientCard('AI / OpenCode', 'Runtime: ' + (runtime.mode || 'disabled'), 'Stored credentials: ' + ((data.counts && data.counts.credentials) || 0)));
  }
  function renderClientProjects(data) {
    var recent = document.getElementById('clientRecentProjects');
    if (recent) { recent.replaceChildren(); (data.projects || []).slice(0, 5).forEach(function (p) { recent.append(projectCard(p)); }); if (!(data.projects || []).length) recent.append(textElement('p', t('noProjects'))); }
    var full = document.getElementById('clientProjectsList');
    if (full) { full.replaceChildren(); (data.projects || []).forEach(function (p) { full.append(projectCard(p)); }); if (!(data.projects || []).length) full.append(textElement('p', t('noProjects'))); }
  }
  function renderClientSessions(data) {
    var rows = [];
    (data.projects || []).forEach(function (p) { (p.workspaces || []).forEach(function (w) { rows.push({ project: p.name, workspace: w }); }); });
    [['clientRecentSessions', rows.slice(0, 5)], ['clientSessionsList', rows]].forEach(function (entry) {
      var box = document.getElementById(entry[0]); if (!box) return; box.replaceChildren();
      if (!entry[1].length) { box.append(textElement('p', 'No workspaces yet.')); return; }
      entry[1].forEach(function (r) { var d = textElement('div', '', 'project-card'); d.append(textElement('strong', r.project)); d.append(textElement('small', 'Workspace ' + r.workspace.status + ' · ' + r.workspace.session_count + ' session(s)')); box.append(d); });
    });
  }
  async function loadClientDashboard() {
    var data = await api('/api/dashboard');
    renderClientSummary(data); renderClientProjects(data); renderClientSessions(data);
  }
  async function loadClientGithub() {
    var panel = document.getElementById('clientGithubPanel');
    try { var s = await api('/api/github/status'); panel.replaceChildren(textElement('p', 'Configured: ' + (s.configured ? 'yes' : 'no') + ' · Connected: ' + (s.connected ? 'yes' : 'no') + (s.account_login ? (' · ' + s.account_login) : '')), textElement('p', 'Open Account to connect. The real GitHub authorization flow is a later phase.')); }
    catch (error) { panel.replaceChildren(textElement('p', error.message)); }
  }
  async function loadClientAi() {
    var panel = document.getElementById('clientAiPanel');
    try { var s = await api('/api/opencode/status'); panel.replaceChildren(textElement('p', 'Runtime mode: ' + s.runtime_mode + ' · healthy: ' + (s.healthy ? 'yes' : 'no')), textElement('p', 'Connect a provider inside a workspace so the key stays server-side.')); }
    catch (error) { panel.replaceChildren(textElement('p', error.message)); }
  }
  var CLIENT_LOADERS = { support: async function () { window.renderClientSupport?.(); }, dashboard: loadClientDashboard, projects: loadClientDashboard, sessions: loadClientDashboard, github: loadClientGithub, ai: loadClientAi, security: async function () {} };
  function setClientView(name) {
    clientView = name;
    if(currentUser?.id)try{sessionStorage.setItem('og-current-client-panel:'+currentUser.id,name);}catch{}
    try{localStorage.setItem('og-clientview',name);}catch(error){}
    document.querySelectorAll('#clientNav [data-client-view]').forEach(function (b) { b.classList.toggle('active', b.dataset.clientView === name); });
    document.querySelectorAll('#clientPage [data-client-panel]').forEach(function (p) { p.classList.toggle('active', p.dataset.clientPanel === name); });
    var loader = CLIENT_LOADERS[name];
    if (loader) return loader();
  }
  window.restoreSavedClientPanel=async function(saved){
    if(!currentUser?.id)return;
    let view=saved||'dashboard';
    if(!saved)try{view=sessionStorage.getItem('og-current-client-panel:'+currentUser.id)||'dashboard';}catch{}
    if(CLIENT_LOADERS[view])await setClientView(view);
  };
  document.querySelectorAll('#clientNav [data-client-view]').forEach(function (button) {
    button.onclick = function () { setClientView(button.dataset.clientView).catch(function (e) { toast(e.message); }); };
  });
  var clientLogout = document.getElementById('clientLogout');
  async function doLogout() {
    try { await window.logoutSession(); } catch (error) { toast(error.message); }
  }
  var logoutBtn = document.getElementById('logoutButton');
  if (logoutBtn) logoutBtn.onclick = doLogout;
  if (clientLogout) clientLogout.onclick = doLogout;

  // --- Client Billing (own subscription only) ---
  function billingCard(label, value, hint) { var c = textElement('article', ''); c.append(textElement('small', label)); c.append(textElement('h3', value)); if (hint) c.append(textElement('p', hint)); return c; }
  async function loadClientBilling() {
    var data = await api('/api/billing/subscription', { cache: 'no-store' });
    var summary = document.getElementById('billingSummary'); if (summary) {
      summary.replaceChildren();
      var planName = data.plan ? data.plan.name : tr('No plan assigned', 'لا توجد خطة');
      const end=data.access.ends_at;
      const days=data.access.remaining_days;
      summary.append(billingCard(tr('Current plan','الخطة الحالية'),data.access.kind==='admin_plan'?planName+' · '+tr('Granted by administration','منح من الإدارة'):data.access.kind==='subscription'?planName:tr('Core trial','تجربة الأساس')));
      summary.append(billingCard(tr('Days remaining','الأيام المتبقية'),days+' '+tr('days','يوم')));
      summary.append(billingCard(tr('Access status','حالة الوصول'),data.access.allowed?tr('Active','نشط'):tr('Expired — renew to continue','انتهت المدة — جدّد للمتابعة')));
      summary.append(billingCard(tr('Expiry','تاريخ الانتهاء'),fmtDate(end)));

    }
    var plans = document.getElementById('billingPlans'); if (plans) {
      plans.replaceChildren();
      var trialCard=textElement('div','','price-card');
      trialCard.append(textElement('b','$0'),textElement('span',tr('Free trial · 50 MB','تجربة مجانية · 50 ميجابايت')),
        textElement('small',tr('One trial for 30 days after verification','تجربة واحدة لمدة 30 يومًا بعد التفعيل')),
        textElement('small',platformOnlyNote()));
      plans.append(trialCard);
      (data.plans || []).forEach(function (plan, idx) {
        var card = textElement('div', '', 'price-card');
        var isCurrent = data.plan && data.plan.id === plan.id;
        var isSelected = data.selected_plan && data.selected_plan.id === plan.id;
        if (idx === (data.plans || []).length - 1) { var tag = textElement('span', tr('Best value', 'الأفضل قيمة'), 'plan-tag'); card.append(tag); }
        if (isCurrent || isSelected) { var chk = textElement('span', '✓', 'plan-check'); chk.title = isCurrent ? tr('Current plan', 'الخطة الحالية') : tr('Selected plan', 'الخطة المحددة'); card.append(chk); }
        card.append(textElement('b', money(plan.price_cents)));
        var duration = plan.durationLabel || planDurationLabel(plan.duration_days);
        card.append(textElement('span', planDisplayName(plan)));
        card.append(textElement('small', planDisplayTerm(plan)));
        card.append(textElement('small',planDescription(plan)));
        card.append(textElement('small',platformOnlyNote()));
        var select = textElement('button', isCurrent ? tr('Current plan', 'الخطة الحالية') : (isSelected ? tr('Selected', 'محددة') : tr('Select', 'اختيار')), 'button small');
        if (isCurrent || isSelected) select.className = 'button small';
        select.onclick = async function () {
          try { await window.beginCheckout(plan.id); }
          catch (error) { apiMessage('billingMessage', error.message, true); }
        };
        card.append(select); plans.append(card);
      });
    }
    var note = document.getElementById('billingPaymentNote'); if (note) note.textContent = platformOnlyNote()+' '+tr('Access starts only after verified payment.','يبدأ الاشتراك المدفوع بعد تأكيد الدفع فقط.');


  }
  // Reuse the existing billing cards/plans without establishing normal login.
  window.loadReactivationBilling=loadClientBilling;
  var billingCancel = document.getElementById('billingCancel');if(billingCancel)billingCancel.hidden=true;
  if (billingCancel) billingCancel.onclick = async function () { try { await api('/api/billing/subscription/cancel', { method: 'POST' }); apiMessage('billingMessage', 'Subscription cancelled'); await loadClientBilling(); } catch (error) { apiMessage('billingMessage', error.message, true); } };
  var billingReactivate = document.getElementById('billingReactivate');if(billingReactivate)billingReactivate.hidden=true;
  if (billingReactivate) billingReactivate.onclick = async function () { try { await api('/api/billing/subscription/reactivate', { method: 'POST' }); apiMessage('billingMessage', 'Reactivated into pending payment'); await loadClientBilling(); } catch (error) { apiMessage('billingMessage', error.message, true); } };
  var billingRenew = document.getElementById('billingRenew');
  if (billingRenew) billingRenew.onclick = async function () { try { const state=await api('/api/billing/subscription');const plan=state.plan||state.selected_plan;if(plan)await window.beginCheckout(plan.id);else document.getElementById('billingPlans').scrollIntoView({block:'center',behavior:'smooth'}); } catch (error) { apiMessage('billingMessage', error.message, true); } };

  // Re-route the auth completion handlers so Account is not the landing page.
  $('#loginForm').onsubmit = async function (event) {
    event.preventDefault();if($('#loginSubmit').disabled||!event.currentTarget.reportValidity())return;
    const identity=value('loginIdentity'),remember=$('#rememberIdentity').checked;
    const button = $('#loginSubmit'); button.disabled = true;
    try {
      renderProfile(await api('/api/auth/login', { method: 'POST', body: JSON.stringify({ identity: value('loginIdentity'), password: $('#loginPassword').value }) }));
      $('#loginPassword').value = '';
      try{if(remember)localStorage.setItem('og-login-identity',identity);else localStorage.removeItem('og-login-identity');}catch(error){}
      await routeHome();
    } catch (error) {
      apiMessage('loginMessage', error.status===403 && error.message.startsWith('Confirm your email')
        ? tr('Your account is awaiting activation. Use Resend verification or contact support.',
             'حسابك بانتظار التفعيل. اختر «إعادة إرسال رسالة التفعيل» أو تواصل مع الدعم.')
        : error.message, true);
    }
    finally { button.disabled = false; }
  };
  // app.js owns registerForm.onsubmit: password signup must display the
  // email verification step and MUST NOT call /api/profile before activation.
  // Do not override registration here; enhancement routing applies only to login.

  navigationReady.then(async function () {
    if(window.passwordRecoveryActive)return;
    var flag = new URLSearchParams(location.search).get('github');
    if (flag) {
      // Keep the callback outcome until the main bootstrap has opened its panel.
      if (flag === 'connected' && currentUser) toast('Check the GitHub identity and connection status.');
      if (flag === 'error') { toast('GitHub connection was not completed'); }
    }
    if (currentUser) {
      try {
        var status = await window.bootstrapGithubStatus;
        var gh = document.getElementById('chatGithub');
        if (gh && status) gh.title = status.connected ? ('GitHub connected as ' + (status.account_login || '')) : (status.configured ? 'GitHub not connected' : 'GitHub integration not configured');
      } catch (error) { /* leave the truthful default title */ }
    }
  });

  // --- Client UI professionalism pass ---
  function tr(en, ar) { return lang === 'ar' ? ar : en; }
  function fmtDate(iso) { if (!iso) return '—'; try { return new Date(iso).toLocaleDateString(lang === 'ar' ? 'ar-u-nu-latn' : 'en-GB'); } catch (e) { return '—'; } }
  function badge(text, kind) { return textElement('span', text, 'badge ' + (kind || 'muted')); }
  function navIcon(href) { var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.className = 'nav-icon'; s.setAttribute('aria-hidden', 'true'); var u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', href); s.appendChild(u); return s; }
  function scIcon(href) { var d = textElement('div', '', 'sc-icon'); d.appendChild(navIcon(href)); return d; }
  function banner(iconHref, text) { var b = textElement('div', text, 'banner'); if (iconHref) b.insertBefore(navIcon(iconHref), b.firstChild); return b; }
  function emptyState(iconHref, title, desc, actionLabel, actionFn) { var box = textElement('div', '', 'empty-state'); var ic = textElement('div', '', 'es-icon'); ic.appendChild(navIcon(iconHref)); box.append(ic); box.append(textElement('h3', title)); if (desc) box.append(textElement('p', desc)); if (actionLabel && actionFn) { var b = textElement('button', actionLabel, 'button'); b.onclick = actionFn; box.append(b); } return box; }
  function listCard(iconHref, title, subtitle) { var card = textElement('div', '', 'list-card'); var ic = textElement('div', '', 'lc-icon'); ic.appendChild(navIcon(iconHref)); card.append(ic); var main = textElement('div', '', 'lc-main'); main.append(textElement('b', title)); if (subtitle) main.append(textElement('small', subtitle)); card.append(main); card.append(textElement('div', '', 'lc-actions')); return card; }
  function statusBadge(status) { var map = { ready: ['good', tr('Ready', 'جاهز')], creating: ['info', tr('Creating', 'جارٍ الإنشاء')], failed: ['danger', tr('Failed', 'فشل')], pushed: ['good', tr('Pushed', 'تم الدفع')], active: ['good', tr('Active', 'نشط')], suspended: ['danger', tr('Suspended', 'موقوف')], cancelled: ['danger', tr('Cancelled', 'ملغى')], pending_payment: ['info', tr('Pending payment', 'بانتظار الدفع')], trial: ['info', tr('Trial', 'تجريبي')], completed: ['good', tr('Completed', 'مكتمل')], idle: ['muted', tr('Idle', 'خامل')], submitted: ['info', tr('Running', 'قيد التشغيل')] }; var m = map[status]; return badge(m ? m[1] : status, m ? m[0] : 'muted'); }
  function statusText(status) { var m = { ready: tr('Ready', 'جاهز'), creating: tr('Creating', 'جارٍ الإنشاء'), failed: tr('Failed', 'فشل'), pushed: tr('Pushed', 'تم الدفع'), active: tr('Active', 'نشط'), pending_email: tr('Awaiting activation', 'بانتظار التفعيل'), suspended: tr('Suspended', 'موقوف'), cancelled: tr('Cancelled', 'ملغى'), pending_payment: tr('Pending payment', 'بانتظار الدفع'), trial: tr('Trial', 'تجريبي'), completed: tr('Completed', 'مكتمل'), idle: tr('Idle', 'خامل'), submitted: tr('Running', 'قيد التشغيل'), expired: tr('Expired', 'منتهي'), archived: tr('Archived', 'مؤرشف'), identity_released: tr('Identity released', 'تم تحرير بيانات التسجيل') }; return m[status] || status; }
  function projectSourceIcon(source) { return source === 'github' ? '#icon-github' : (source === 'template' ? '#icon-grid' : '#icon-folder'); }

  function injectNavIcons() {
    var map = { dashboard: '#icon-home', projects: '#icon-folder', sessions: '#icon-chat', opencode: '#icon-opencode', ai: '#icon-opencode', github: '#icon-github', billing: '#icon-file', account: '#icon-user', security: '#icon-shield', overview: '#icon-grid', users: '#icon-user', plans: '#icon-file', reports: '#icon-diff', audit: '#icon-file', health: '#icon-terminal', policy: '#icon-shield', trial: '#icon-clock', settings: '#icon-settings' };
    document.querySelectorAll('#clientNav button, #adminNav button').forEach(function (b) {
      if (b.querySelector('.nav-icon')) return;
      var key = b.dataset.clientView || b.dataset.adminView || (b.dataset.go === 'billingPage' ? 'billing' : (b.dataset.go === 'accountPage' ? 'account' : ''));
      var href = map[key]; if (!href) return;
      var label = document.createElement('span'); label.className = 'nav-label';
      var i18nKey = b.dataset.i18n;
      if (i18nKey) { label.dataset.i18n = i18nKey; b.removeAttribute('data-i18n'); }
      label.textContent = b.textContent;
      b.textContent = '';
      b.appendChild(navIcon(href));
      b.appendChild(label);
    });
  }

  function projectNode(p) {
    var card = listCard(projectSourceIcon(p.source_type), p.name, p.source_type + (p.remote_branch ? ' · ' + p.remote_branch : ''));
    var actions = card.querySelector('.lc-actions');
    (p.workspaces || []).forEach(function (w) {
      card.querySelector('.lc-main').append(textElement('small', tr('Workspace', 'مساحة عمل') + ': ' + w.status + ' · ' + w.session_count + ' ' + tr('sessions', 'جلسات')));
      if (w.cache && (w.cache.warning || w.cache.expired)) card.querySelector('.lc-main').append(textElement('small', window.workspaceRetentionNotice(w.cache), 'project-retention-warning'));
      var open = textElement('button', tr('Open', 'فتح'), 'button ghost small'); open.onclick = function () { openWorkspace(p, w); }; actions.append(open);
    });
    var rename = textElement('button', tr('Rename', 'إعادة تسمية'), 'button ghost small');
    rename.onclick = async function () { var n = await window.requestInput(tr('Rename project', 'إعادة تسمية المشروع'), p.name); if (n === null) return; n = n.trim(); if (!n) return; try { await api('/api/projects/' + p.id, { method: 'PATCH', body: JSON.stringify({ name: n }) }); toast(tr('Project renamed', 'تمت إعادة التسمية')); await setClientView(clientView); } catch (e) { toast(e.message); } };
    var archive = textElement('button', tr('Archive', 'أرشفة'), 'button ghost small');
    archive.onclick = async function () { if (!await window.confirmAction(tr('Archive this project? Files are preserved.', 'أرشفة هذا المشروع؟ تُحفظ الملفات.'))) return; try { await api('/api/projects/' + p.id + '/archive', { method: 'POST' }); toast(tr('Project archived', 'تمت الأرشفة')); await setClientView(clientView); } catch (e) { toast(e.message); } };
    actions.append(rename); actions.append(archive);
    return card;
  }

  // Project-owned Pi conversation history. Read/delete archives through Pi only;
  // the current Pi conversation and source files are never selected or altered.
  function renderProjectArchivedConversations(data) {
    var panel=document.querySelector('[data-client-panel="projects"]');
    if(!panel)return;
    var host=document.getElementById('clientPiArchivedConversations');
    if(!host){host=textElement('section','','client-pi-archives');host.id='clientPiArchivedConversations';
      panel.append(host);}
    host.replaceChildren();
    const heading=document.createElement('h2');
    heading.textContent=tr('Archived Pi conversations','المحادثات المؤرشفة في Pi');
    const help=textElement('p',tr(
      'Open an archive to read it or permanently delete only that saved conversation. Project files and the active chat are preserved.',
      'اعرض المحادثات المؤرشفة أو احذف محادثة مؤرشفة نهائيًا فقط. تبقى ملفات المشروع ومحادثته الحالية محفوظة.'));
    host.append(heading,help);
    const projects=(data.projects||[]).filter(p=>(p.workspaces||[]).length);
    if(!projects.length){host.append(textElement('p',tr('No projects to browse.','لا توجد مشاريع لعرض أرشيفها.')));return;}
    const owner=String(currentUser?.id||'');
    for(const project of projects){
      const group=document.createElement('details');group.className='client-pi-archives-project';
      const summary=document.createElement('summary');summary.textContent=project.name;
      group.append(summary);
      const list=document.createElement('div');list.className='client-pi-archives-list';group.append(list);
      host.append(group);
      const valid=()=>group.isConnected&&String(currentUser?.id||'')===owner;
      const refresh=async()=>{
        if(!valid())return;
        list.replaceChildren(textElement('p',tr('Loading saved chats…','جارٍ تحميل المحادثات المحفوظة…')));
        const records=[];
        for(const workspace of project.workspaces||[]){
          try{
            const result=await window.nativeSession.projectArchives(project.id,workspace.id);
            if(!valid())return;
            for(const item of result.archives||[])records.push({workspace,item});
          }catch(error){records.push({workspace,error:error.message});}
        }
        if(!valid())return;
        list.replaceChildren();
        if(!records.length){
          list.append(textElement('p',tr('No archived Pi chats in this project.','لا توجد محادثات Pi مؤرشفة لهذا المشروع.')));
          return;
        }
        records.sort((a,b)=>(b.item?.archived_at||0)-(a.item?.archived_at||0));
        for(const record of records){
          if(record.error){list.append(textElement('p',record.error,'api-message show error'));continue;}
          const archive=record.item,workspace=record.workspace;
          const line=document.createElement('div');line.className='client-pi-archive-row';
          const date=new Date(archive.archived_at);
          const label=textElement('strong',
            (Number.isFinite(date.getTime())?date.toLocaleString(lang==='ar'?'ar-YE':'en-GB'):archive.id)+
            ' · '+Math.ceil((Number(archive.bytes)||0)/1024)+' KB');
          const actions=document.createElement('div');actions.className='client-pi-archive-actions';
          const view=textElement('button',tr('View','عرض'),'button ghost small');
          const remove=textElement('button',tr('Delete permanently','حذف نهائي'),'button ghost small');
          view.type=remove.type='button';actions.append(view,remove);line.append(label,actions);list.append(line);
          const preview=document.createElement('div');preview.className='client-pi-archive-preview';preview.hidden=true;
          line.append(preview);
          view.onclick=async()=>{
            if(!valid())return;
            if(!preview.hidden){preview.hidden=true;view.textContent=tr('View','عرض');return;}
            view.disabled=true;preview.hidden=false;
            preview.replaceChildren(textElement('p',tr('Loading messages…','جارٍ تحميل الرسائل…')));
            try{
              const data=await window.nativeSession.projectArchiveMessages(project.id,workspace.id,archive.id);
              if(!valid())return;
              preview.replaceChildren();
              for(const message of data.messages||[]){
                const row=document.createElement('article');row.className='client-pi-archive-message';
                row.append(textElement('strong',message.role==='user'?tr('You','أنت'):'Pi'));
                const body=document.createElement('p');body.dir='auto';body.textContent=message.text;
                row.append(body);preview.append(row);
              }
              if(!preview.childElementCount)preview.append(textElement('p',
                tr('No readable text messages.','لا توجد رسائل نصية قابلة للعرض.')));
              if(data.truncated)preview.append(textElement('small',
                tr('Preview limited to 250 text messages; original history remains saved.',
                  'المعاينة حتى 250 رسالة؛ الأرشيف الأصلي محفوظ.')));
              view.textContent=tr('Hide','إخفاء');
            }catch(error){preview.replaceChildren(textElement('p',error.message));}
            finally{view.disabled=false;}
          };
          remove.onclick=async()=>{
            if(!valid())return;
            if(!await window.confirmAction(tr(
              'Permanently delete this archived Pi conversation from "'+project.name+'"? This cannot be undone. The current conversation and project files are not affected.',
              'هل تريد حذف محادثة Pi المؤرشفة من المشروع «'+project.name+'» نهائيًا؟ لا يمكن استعادتها. لن تتأثر المحادثة الحالية أو ملفات المشروع.')))return;
            const typed=await window.requestInput(
              tr('Type DELETE to confirm permanent removal of this archived chat.',
                'اكتب DELETE لتأكيد الحذف النهائي لهذه المحادثة المؤرشفة.'),'');
            if(typed!=='DELETE'){if(typed!==null)toast(tr('Delete confirmation was not accepted.','لم يتم تأكيد الحذف.'));return;}
            if(!valid())return;
            remove.disabled=true;
            try{
              const result=await window.nativeSession.deleteProjectArchive(project.id,workspace.id,archive.id);
              if(!valid())return;
              if(!result?.deleted||result.id!==archive.id)throw Error('Pi did not confirm archived chat removal');
              toast(tr('Archived conversation deleted permanently.','تم حذف المحادثة المؤرشفة نهائيًا.'));
              await refresh();
            }catch(error){if(valid())toast(error.message);}
            finally{remove.disabled=false;}
          };
        }
      };
      group.addEventListener('toggle',()=>{if(group.open)void refresh();});
    }
  }

  loadClientDashboard = async function () {
    var data = await api('/api/dashboard');
    var p = data.profile || {}, gh = data.github || {}, rt = data.runtime || {}, access = data.access || {};
    var box = document.getElementById('clientSummary'); if (box) {
      box.replaceChildren(); box.className = 'card-grid';
      var items = [
        ['#icon-file', tr('Plan / Trial', 'الخطة / التجربة'), access.kind === 'subscription' ? p.plan : tr('Core trial', 'تجربة الأساس'), access.allowed ? tr('Active', 'نشط') : tr('Expired', 'منتهي')],
        ['#icon-clock', tr('Days remaining', 'الأيام المتبقية'), (typeof access.remaining_days === 'number' ? access.remaining_days : '—'), tr('Ends', 'تنتهي') + ' ' + fmtDate(access.ends_at)],
        ['#icon-opencode', tr('OpenCode', 'OpenCode'), rt.mode === 'local' ? tr('Local runtime', 'تشغيل محلي') : tr('Runtime disabled', 'التشغيل معطّل'), tr('Mode', 'الوضع') + ': ' + (rt.mode || 'disabled')],
        ['#icon-github', tr('GitHub', 'GitHub'), gh.connected ? tr('Connected', 'متصل') : tr('Not connected', 'غير متصل'), gh.connected ? (gh.account_login || '') : (gh.configured ? tr('Ready to connect', 'جاهز للربط') : tr('Not configured', 'غير مكوّن'))],
        ['#icon-folder', tr('Projects', 'المشاريع'), (data.counts ? data.counts.projects : 0), tr('Workspaces', 'مساحات العمل') + ': ' + (data.counts ? data.counts.workspaces : 0)],
        ['#icon-chat', tr('Sessions', 'الجلسات'), (data.counts ? data.counts.sessions : 0), tr('Total', 'الإجمالي')]
      ];
      items.forEach(function (it) { var card = textElement('div', '', 'summary-card'); card.append(scIcon(it[0])); var t = textElement('div', ''); t.append(textElement('small', it[1])); t.append(textElement('b', it[2])); var sm = textElement('small', it[3]); t.append(sm); card.append(t); box.append(card); });
    }
    var qa = document.getElementById('clientQuickActions');
    if (!qa) { qa = textElement('div', '', 'quick-actions'); qa.id = 'clientQuickActions';
      [['#icon-plus', tr('New project', 'مشروع جديد'), function () { page('onboarding'); }], ['#icon-folder', tr('Open workspace', 'فتح مساحة عمل'), function () { setClientView('projects'); }], ['#icon-github', tr('New GitHub connection', 'ربط GitHub جديد'), function () { void window.startFreshGithubConnection(); }], ['#icon-opencode', tr('Configure AI provider', 'تهيئة مزوّد الذكاء'), function () { setClientView('ai'); }]].forEach(function (q) { var btn = textElement('button', '', 'button ghost'); btn.appendChild(navIcon(q[0])); btn.appendChild(textElement('span', q[1])); btn.onclick = q[2]; qa.append(btn); });
      var summaryEl = document.getElementById('clientSummary'); if (summaryEl && summaryEl.parentNode) summaryEl.parentNode.insertBefore(qa, summaryEl);
    }
    renderClientProjectsUI(data); renderProjectArchivedConversations(data); renderClientSessionsUI(data);
    const panel=document.querySelector('[data-client-panel="projects"]');
    if(panel&&window.renderOwnedArchivedProjects){
      let archive=document.getElementById('clientOwnedArchivedProjects');
      if(!archive){archive=textElement('section','','client-owned-project-archives');archive.id='clientOwnedArchivedProjects';panel.insertBefore(archive,document.getElementById('clientPiArchivedConversations'));}
      await window.renderOwnedArchivedProjects(archive);
    }
  };

  window.refreshClientProjectArchiveView=async()=>{const data=await api('/api/dashboard');renderClientProjectsUI(data);renderProjectArchivedConversations(data);};
  window.addEventListener('authentication-cleared',()=>document.getElementById('clientOwnedArchivedProjects')?.replaceChildren());
  function renderClientProjectsUI(data) {
    var box = document.getElementById('clientRecentProjects'); var full = document.getElementById('clientProjectsList');
    if (box) box.replaceChildren(); if (full) full.replaceChildren();
    var projects = data.projects || [];
    if (!projects.length) { var es = emptyState('#icon-folder', tr('No projects yet', 'لا توجد مشاريع بعد'), tr('Create a blank project or start from a template.', 'أنشئ مشروعًا فارغًا أو ابدأ من قالب.'), tr('New project', 'مشروع جديد'), function () { page('onboarding'); }); if (box) box.append(es); if (full) full.append(es); return; }
    projects.forEach(function (p) { if (full) full.append(projectNode(p)); });
    projects.slice(0, 5).forEach(function (p) { if (box) box.append(projectNode(p)); });
  }

  var clientSessionsRevision = 0;
  async function renderClientSessionsUI(data) {
    var revision = ++clientSessionsRevision, owner = currentUser && currentUser.id;
    var box = document.getElementById('clientRecentSessions'); var full = document.getElementById('clientSessionsList');
    if (box) box.replaceChildren(); if (full) full.replaceChildren();
    var ws = []; (data.projects || []).forEach(function (p) { (p.workspaces || []).forEach(function (w) { ws.push({ project: p.name, projectObj: p, workspace: w }); }); });
    var rows;
    try { rows = await api('/api/sessions?include_archived=true'); }
    catch (e) { if (revision === clientSessionsRevision && full) full.append(textElement('p', e.message, 'api-message show error')); return; }
    if (revision !== clientSessionsRevision || !currentUser || currentUser.id !== owner) return;
    var all = rows.map(function (s) { var context = ws.find(function (w) { return w.workspace.id === s.workspace_id; }); return context ? Object.assign({ session: s }, context) : null; }).filter(Boolean);
    var category = full && full.dataset.sessionCategory || 'active';
    var labels = {active:tr('Active','نشطة'), running:tr('Running','قيد التنفيذ'), closed:tr('Closed','مغلقة'), archived:tr('Archived','مؤرشفة'), completed:tr('Completed','مكتملة'), failed:tr('Failed','فشلت')};
    function action(r, kind, label) {
      var button = textElement('button', label, 'button ghost small'); button.type = 'button'; button.dataset.sessionAction = kind;
      button.onclick = async function () {
        if (kind === 'delete' && !await window.confirmAction(tr('Delete from client history? OpenCode history and project files are preserved.', 'حذف من سجل العميل؟ يبقى سجل OpenCode وملفات المشروع محفوظة.'))) return;
        button.disabled = true;
        try {
          if (kind === 'open') { await openWorkspace(r.projectObj, r.workspace); await selectSession(r.session); return; }
          var result = await api('/api/sessions/' + r.session.id + (kind === 'delete' ? '' : '/' + kind), {method:kind === 'delete' ? 'DELETE' : 'POST'});
          window.dispatchEvent(new CustomEvent('workspace-session-lifecycle', {detail:{sessionId:r.session.id, workspaceId:r.workspace.id, action:kind, result:result}}));
          await renderClientSessionsUI(data);
        } catch (e) { toast(e.message); } finally { button.disabled = false; }
      }; return button;
    }
    function render(target, list, managed) {
      if (!target) return; target.replaceChildren();
      if (managed) {
        var filters = textElement('div', '', 'session-filters');
        [['active','Active','نشطة'],['closed','Previous / Closed','سابقة / مغلقة'],['archived','Archived','مؤرشفة']].forEach(function (entry) {
          var button = textElement('button', tr(entry[1],entry[2]), 'button ghost small');button.type='button';button.id='clientSessions-'+entry[0];button.setAttribute('aria-pressed',String(category===entry[0]));
          button.onclick=function(){full.dataset.sessionCategory=entry[0];category=entry[0];render(full,all.filter(function(r){return r.session.lifecycle===category;}),true);};filters.append(button);
        });target.append(filters);
      }
      if (!list.length) { target.append(emptyState('#icon-chat', tr('No sessions in this category', 'لا توجد جلسات في هذا القسم'), tr('Open a workspace or choose another category.', 'افتح مساحة عمل أو اختر قسمًا آخر.'))); return; }
      list.forEach(function (r) {
        var card = listCard('#icon-chat', r.session.title || tr('Session', 'جلسة'), r.project + ' · ' + (labels[r.session.status] || r.session.status)), actions = card.querySelector('.lc-actions');card.dataset.sessionId=r.session.id;
        actions.append(statusBadge(r.session.status));
        if (r.session.lifecycle === 'archived') actions.append(action(r,'restore',tr('Restore','استعادة')));
        else { actions.append(action(r,'open',tr('Open','فتح'))); if (managed) actions.append(action(r,r.session.lifecycle==='active'?'close':'archive',r.session.lifecycle==='active'?tr('Close / Disconnect','إغلاق / فصل'):tr('Archive','أرشفة'))); }
        if (managed && r.session.lifecycle !== 'active') actions.append(action(r,'delete',tr('Delete from history','حذف من السجل')));
        target.append(card);
      });
    }
    render(box,all.filter(function(r){return r.session.lifecycle!=='archived';}).slice(0,5),false);
    render(full,all.filter(function(r){return r.session.lifecycle===category;}),true);
  }

  loadClientGithub = async function () {
    var panel = document.getElementById('clientGithubPanel'); if (!panel) return;
    try { var s = await api('/api/github/status');
      if(s.pending){panel.replaceChildren();window.renderGithubConfirmation(panel,s,loadClientGithub);return;}
      if (s.connected) {
        panel.replaceChildren();
        panel.append(textElement('h3', tr('GitHub connected', 'GitHub متصل')));
        panel.append(textElement('p', (s.account_login || '') + ' · ' + (s.target_type || 'User')));
        var disc = textElement('button', tr('Disconnect', 'فصل'), 'button ghost'); disc.onclick = async function () { try { if(!await window.confirmAction(tr('Disconnect GitHub, revoke its token and remove your verified personal App installation? All project files and unpushed changes remain.','فصل GitHub وإبطال رمزه وإزالة تثبيت التطبيق الشخصي المتحقق؟ تبقى ملفات المشاريع والتعديلات غير المرفوعة.')))return; await api('/api/github/disconnect', { method: 'POST' }); toast(tr('Disconnected', 'تم الفصل')); await loadClientGithub(); } catch (e) { toast(e.message); } }; panel.append(disc);
      } else {
        var cp = textElement('div', '', 'connect-panel');
        var ic = textElement('div', '', 'cp-icon'); ic.appendChild(navIcon('#icon-github')); cp.append(ic);
        cp.append(textElement('h3', tr('New GitHub connection', 'ربط GitHub جديد')));
        cp.append(textElement('p', tr('Link your GitHub account to clone repositories and push changes. Tokens stay on the server and are never stored in your browser.', 'اربط حسابك على GitHub لاستنساخ المستودعات وإرسال التغييرات. تبقى الرموز على الخادم ولا تُخزَّن في متصفحك.')));
        var btn = textElement('button', tr('New GitHub connection', 'ربط GitHub جديد'), 'button');
        btn.onclick = function () { void window.startFreshGithubConnection(); };
        if (!s.configured) { btn.disabled = true; btn.title = tr('GitHub App is not configured', 'تطبيق GitHub غير مكوّن'); }
        cp.append(btn); panel.replaceChildren(cp);
      }
    } catch (e) { panel.replaceChildren(textElement('p', e.message)); }
  };

  loadClientAi = async function () {
    var panel = document.getElementById('clientAiPanel'); if (!panel) return;
    panel.replaceChildren();
    try {
      var s = await api('/api/opencode/status');
      var rtCard = listCard('#icon-opencode', tr('Runtime', 'وقت التشغيل'), tr('Status', 'الحالة') + ': ' + (s.healthy ? tr('healthy', 'سليم') : tr('unavailable', 'غير متاح')) + ' · ' + tr('Mode', 'الوضع') + ': ' + s.runtime_mode);
      rtCard.querySelector('.lc-actions').append(statusBadge(s.healthy ? 'ready' : 'failed')); panel.append(rtCard);
      panel.append(listCard('#icon-settings', tr('Provider', 'المزوّد'), tr('Connect a provider inside a workspace; the key stays server-side.', 'اربط مزوّدًا داخل مساحة عمل؛ يبقى المفتاح على الخادم.')));
      panel.append(listCard('#icon-shield', tr('Tools & permissions', 'الأدوات والأذونات'), tr('Sensitive commands always require approval.', 'الأوامر الحساسة تتطلب موافقة دائمًا.')));
      var qa = textElement('div', '', 'quick-actions'); var cta = textElement('button', tr('Open OpenCode Workspace', 'فتح مساحة عمل OpenCode'), 'button'); cta.onclick = function () { setClientView('projects'); }; qa.append(cta); panel.append(qa);
      if (s.runtime_mode !== 'local') panel.append(banner('#icon-opencode', tr('OpenCode is disabled on this server. The runtime is available only for trusted local development and is not publicly exposed.', 'OpenCode معطّل على هذا الخادم. وقت التشغيل متاح للتطوير المحلي الموثوق فقط وغير معرّض للعامة.')));
    } catch (e) { panel.replaceChildren(textElement('p', e.message)); }
  };

  async function renderSecurityPanel() {
    var panel = document.getElementById('clientSecurityPanel'); if (!panel) return;
    panel.replaceChildren();
    [['#icon-shield', tr('Password', 'كلمة المرور'), tr('Password change is not available yet.', 'تغيير كلمة المرور غير متاح بعد.'), 'muted', tr('Coming later', 'لاحقًا')], ['#icon-user', tr('Active session', 'الجلسة النشطة'), tr('HttpOnly, SameSite=Strict cookie.', 'ملف تعريف ارتباط HttpOnly وSameSite=Strict.'), 'good', tr('Active', 'نشطة')], ['#icon-settings', tr('Two-factor authentication', 'المصادقة الثنائية'), tr('Not configured.', 'غير مكوّنة.'), 'muted', tr('Not configured', 'غير مكوّنة')], ['#icon-terminal', tr('Devices & sessions', 'الأجهزة والجلسات'), tr('Device management is not available yet.', 'إدارة الأجهزة غير متاحة بعد.'), 'muted', tr('Coming later', 'لاحقًا')]].forEach(function (r) { var row = listCard(r[0], r[1], r[2]); row.append(badge(r[4], r[3])); panel.append(row); });
  }

  function accountText(tag,en,ar,cls){const node=textElement(tag,tr(en,ar),cls);node.dataset.accountEn=en;node.dataset.accountAr=ar;return node;}
  async function loadClientAccount() {
    var user=currentUser;if(!user)return;renderProfile(user);
    var box=document.getElementById('accountSummary');if(!box)return;box.replaceChildren();
    var information=textElement('div','', 'summary-card');information.id='accountUsage';information.append(textElement('p',tr('Loading usage and access…','جارٍ تحميل الاستخدام والصلاحيات…')));box.append(information);
    try {
      var data=await api('/api/dashboard');if(currentUser?.id!==user.id)return;renderProfile(data.profile);
      var access=data.access,advanced=access.advanced_trial;
      var heading=textElement('header','','account-card-heading'),icon=textElement('span','','account-card-icon');icon.append(navIcon('#icon-shield'));
      var headingText=textElement('div');headingText.append(accountText('h3','Account status','حالة الحساب'),accountText('p','Your current access.','معلومات الوصول الحالية.'));
      var stateNames={active:['Active','نشط'],suspended:['Suspended','معلّق'],deletion_requested:['Deletion requested','طلب حذف'],archived:['Archived','مؤرشف']};
      var state=accountText('span',...(stateNames[data.profile.status]||['Unavailable','غير متاح']),'account-state');heading.append(icon,headingText,state);information.replaceChildren(heading);
      var plan=access.reason==='subscription'?(data.profile.plan?[data.profile.plan,data.profile.plan]:['Active subscription','اشتراك نشط']):access.allowed?['Core trial','تجربة الأساس']:['Access expired','انتهت مدة الوصول'];
      var planRow=textElement('div','','account-info-row');planRow.append(accountText('small','Current access','الوصول الحالي'),accountText('span',...plan));information.append(planRow);
      var daysRow=textElement('div','','account-info-row');var days=access.remaining_days??access.core_trial.remaining_days;daysRow.append(accountText('small','Time remaining','الوقت المتبقي'),accountText('span',days+' days',days+' يومًا','account-days'));information.append(daysRow);
      var advancedNotice=textElement('div','','account-advanced-notice');advancedNotice.append(navIcon('#icon-clock'),accountText('p',advanced.state==='not_started'?'Advanced trial: 10 days from first actual use, capped by core trial.':'Advanced trial: '+advanced.remaining_days+' days remaining',advanced.state==='not_started'?'التجربة المتقدمة: 10 أيام من أول استخدام فعلي ولا تتجاوز تجربة الأساس.':'التجربة المتقدمة: '+advanced.remaining_days+' يوم متبقٍ'));information.append(advancedNotice);
      var billing=accountText('button','View subscription & invoices','عرض الاشتراك والفواتير','button ghost small account-billing-link');billing.type='button';billing.onclick=()=>window.openClientView('billing');information.append(billing);
      var extras=document.getElementById('accountDetailsBody');extras.replaceChildren();
      var language=document.getElementById('accountLanguage'),appearance=document.getElementById('accountAppearance');language.value=lang;appearance.value=dark?'dark':'light';
      language.onchange=async()=>{lang=language.value;await savePrefs();await window.openClientView('account');};appearance.onchange=async()=>{dark=appearance.value==='dark';await savePrefs();};
      document.querySelector('[data-client-panel=account] [data-edit-profile]').onclick=async()=>{if(await window.editProfileForm())await window.openClientView('account');};
      document.getElementById('accountReturnWorkspace').onclick=()=>window.openClientWorkspace().catch(error=>toast(error.message));
      document.querySelectorAll('[data-account-section]').forEach(button=>button.onclick=()=>window.openClientView(button.dataset.accountSection));
      var connections=textElement('button',tr('Connected providers · selected workspace','المزوّدات المتصلة · مساحة العمل المختارة'),'button ghost small');connections.onclick=()=>window.openConnections('providers');extras.append(connections);
      if(!access.advanced_integrations||!access.core_access){var upgrade=textElement('button',tr('View plans / upgrade','عرض الخطط / الاشتراك'),'button small');upgrade.onclick=()=>window.openClientView('billing');extras.append(upgrade);}
      var storage=document.createElement('details');storage.append(textElement('summary',tr('Shared Gateway storage · local + GitHub','مساحة Gateway الموحدة · المحلي وGitHub')));var usage=textElement('div','');storage.append(usage);extras.append(storage);var loaded=false;
      storage.ontoggle=async()=>{if(!storage.open||loaded)return;loaded=true;usage.replaceChildren(textElement('p',tr('Loading storage usage…','جارٍ تحميل استخدام التخزين…')));try{var sum=await api('/api/profile/storage');if(currentUser?.id!==user.id)return;usage.replaceChildren(textElement('p',tr('Shared usage across ALL local + GitHub workspaces: ','الاستخدام الموحد لجميع مشاريع المحلي وGitHub: ')+sum.used_mb+' / '+sum.limit_mb+' MB · '+tr('Remaining: ','المتبقي: ')+(sum.remaining_bytes/1048576).toFixed(2)+' MB · '+tr('Local: ','محلي: ')+sum.local_used_mb+' MB · GitHub: '+sum.github_used_mb+' MB'));}catch(error){loaded=false;usage.replaceChildren(textElement('p',error.message));}};
      var signIns=textElement('div','','account-sign-ins');signIns.append(textElement('h4',tr('Link a sign-in identity','ربط هوية للدخول')));extras.append(signIns);
      api('/api/auth/social/options').then(function(options){if(currentUser?.id!==user.id||!signIns.isConnected)return;for(const provider of ['google']){var link=textElement('button',tr('Link sign-in with ','ربط الدخول عبر ')+provider,'button ghost small');link.disabled=!options[provider];link.title=link.disabled?tr('Not configured on this server','غير مهيأ على هذا الخادم'):'';link.onclick=()=>window.linkSignInProvider(provider);signIns.append(link);}signIns.append(textElement('p',tr('Sign-in identity does not authorize GitHub repositories. Linking requires an active sign-in session.','هوية الدخول لا تمنح صلاحية لمستودعات GitHub. الربط يتطلب جلسة دخول نشطة.')));}).catch(function(error){signIns.append(textElement('p',error.message));});
      extras.append(textElement('h4',tr('How your data is handled','كيف تُدار بياناتك')),textElement('p',tr('Local projects remain on Gateway. GitHub repositories remain in your GitHub account; OpenCode uses a server-side working copy. Credentials are encrypted server-side. Trial expiry does not delete files. Local project files are cleaned after 7 days of meaningful inactivity; temporary GitHub worktrees after 73 hours. Customer records are archived after 90 days of expired access; identity, billing history and explicit marketing-consent state are preserved, while operational secrets are removed. Hardware isolation is not provided.','تبقى المشاريع المحلية في Gateway ومستودعات GitHub في حسابك؛ يستخدم OpenCode نسخة عمل على الخادم. تُشفّر بيانات الاعتماد على الخادم. انتهاء التجربة لا يحذف الملفات. تُنظّف ملفات المشاريع المحلية بعد 7 أيام من الخمول الحقيقي ونسخ GitHub المؤقتة بعد 73 ساعة. يُؤرشف العميل بعد 90 يومًا من انتهاء الوصول مع حفظ الهوية وسجل الفوترة وحالة الموافقة التسويقية الصريحة، وتنظيف بيانات التشغيل الحساسة. لا يُقدّم عزل عتادي.')));
    } catch(error){if(currentUser?.id===user.id)information.replaceChildren(textElement('p',error.message));}
  }

  CLIENT_LOADERS = { ...CLIENT_LOADERS, dashboard: loadClientDashboard, projects: loadClientDashboard, sessions: loadClientDashboard, github: loadClientGithub, ai: loadClientAi, billing: loadClientBilling, account: loadClientAccount, security: renderSecurityPanel };
  injectNavIcons();

  var editProfile = textElement('button', tr('Edit profile', 'تعديل الملف'), 'button ghost small'); editProfile.type = 'button';
  editProfile.onclick = async function () { await window.editProfileForm(); };
  var personalInfo = document.querySelector('#accountPage .settings-list');
  if (personalInfo) personalInfo.append(editProfile);
  /* ===== fixed headers, header auth, back navigation, advanced data grids ===== */
  'use strict';

  var tr = function (a, b) { return lang === 'ar' ? b : a; };
  function icon(id, cls) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', cls || 'ui-icon');
    svg.setAttribute('aria-hidden', 'true');
    var use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }

  /* ============ 1. header actions: back + login on every page ============ */
  var navStack = ['landing'];
  var goingBack = false;

  var HEADERS = [
    { sel: '.welcome-topbar', host: 'landing' },
    { sel: '#authPage .onboard-top', host: 'authPage' },
    { sel: '#onboarding .onboard-top', host: 'onboarding' },
    { sel: '#clientPage .portal-header', host: 'clientPage' },
    { sel: '#adminPage .portal-header', host: 'adminPage' },
    { sel: '#workspacePage .project-bar', host: 'workspacePage' },
  ];

  function syncHeaderState() {
    var authed = !!currentUser;
    document.querySelectorAll('[data-header-login]').forEach(function (b) { b.hidden = authed; });
    document.querySelectorAll('[data-page-back]').forEach(function (b) { b.hidden = navStack.length < 2; });
  }

  HEADERS.forEach(function (cfg) {
    var header = document.querySelector(cfg.sel);
    if (!header || header.querySelector('[data-page-back]')) return;

    var cluster = el('div', 'header-actions');

    var back = el('button', 'icon page-back');
    back.type = 'button';
    back.setAttribute('data-page-back', '');
    back.setAttribute('aria-label', tr('Back', 'رجوع'));
    back.title = tr('Back', 'رجوع');
    back.hidden = true;
    back.append(icon('icon-back'));
    back.onclick = function () {
      if (navStack.length < 2) return;
      navStack.pop();
      goingBack = true;
      page(navStack[navStack.length - 1]);
    };
    header.insertBefore(back, header.firstChild);

    if (cfg.host !== 'clientPage' && cfg.host !== 'adminPage') {
      var login = el('button', 'button ghost small');
      login.type = 'button';
      login.setAttribute('data-header-login', '');
      login.append(icon('icon-login'), el('span', '', tr('Sign in', 'تسجيل الدخول')));
      login.onclick = function () { page('authPage'); };
      cluster.append(login);
    }

    var logout = header.querySelector('#logoutButton, #adminLogoutButton');
    var mirror = header.querySelector('.lang-mirror');
    if (logout) cluster.append(logout);
    if (mirror) cluster.append(mirror);
    header.append(cluster);
  });

  document.addEventListener('click', function (event) {
    var t = event.target.closest('[data-signout]');
    if (!t) return;
    event.preventDefault();
    window.logoutSession().catch(function (error) { toast(error.message); });
  });

  function signOutRow() {
    var row = el('div', 'signout-row');
    row.append(el('p', '', tr('Signed in as', 'مسجّل الدخول باسم') + ' ' + (currentUser ? currentUser.email : '')));
    var b = el('button', 'button ghost small');
    b.type = 'button';
    b.setAttribute('data-signout', '');
    b.append(icon('icon-logout'), el('span', '', tr('Sign out', 'تسجيل الخروج')));
    row.append(b);
    return row;
  }

  /* ============ 2. navigation stack ============ */
  var innerPage = page;
  page = async function (id) {
    if (!goingBack && navStack[navStack.length - 1] !== id) {
      navStack.push(id);
      if (navStack.length > 25) navStack.shift();
    }
    goingBack = false;
    await innerPage(id);
    if (id === 'landing') await renderPricing();
    syncHeaderState();
  };
  syncHeaderState();

  /* ============ 3. advanced data grid ============ */
  function gridBtn(iconId, label, onClick, disabled) {
    var b = el('button', 'grid-btn');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    if (disabled) {
      b.setAttribute('aria-disabled', 'true');
      b.disabled = true;
    } else {
      b.onclick = onClick;
    }
    b.append(icon(iconId));
    return b;
  }

  window.adminRecordAction=gridBtn;
  window.openAdminRecordReview=(title,fields)=>openModal(title,kv(fields.map(([label,value])=>[label,value??'—'])));

  function cellActions(items) {
    var wrap = el('div', 'grid-actions');
    items.forEach(function (it) { wrap.append(gridBtn(it[0], it[1], it[2], it[3])); });
    return wrap;
  }

  /* Wrap a table into a searchable / sortable grid. Re-runnable. */
  function enhanceGrid(tbody, opts) {
    opts = opts || {};
    var table = tbody.closest('table');
    if (!table) return null;
    var wrap = table.closest('.datagrid') || table.parentNode;
    if (!wrap.classList.contains('datagrid')) {
      wrap.classList.add('datagrid');
      var tools = el('div', 'datagrid-tools');
      var search = el('div', 'grid-search');
      var input = document.createElement('input');
      input.type = 'search';
      input.placeholder = tr('Search rows', 'ابحث في الصفوف');
      input.setAttribute('aria-label', tr('Search rows', 'ابحث في الصفوف'));
      search.append(icon('icon-search'), input);
      var count = el('span', 'grid-count');
      tools.append(search, count);
      wrap.insertBefore(tools, wrap.firstChild);
      var scroll = el('div', 'grid-scroll');
      wrap.append(scroll);
      scroll.append(table);
      if (opts.readonly) {
        var note = el('div', 'grid-note');
        note.append(el('span', 'readonly-pill', tr('Read only', 'للقراءة فقط')), el('span', '', opts.readonly));
        wrap.append(note);
      }
    }
    var countEl = wrap.querySelector('.grid-count');
    var searchInput = wrap.querySelector('.grid-search input');
    if (searchInput) searchInput.oninput = function () { filter(searchInput.value); };
    var rows = Array.prototype.slice.call(tbody.querySelectorAll('tr'));

    rows.forEach(function (row, index) {
      row.dataset.rowId = row.dataset.rowId || String(index);
      if (opts.actions) {
        var last = row.lastElementChild;
        if (last && !last.classList.contains('grid-actions')) {
          var td = document.createElement('td');
          td.append(opts.actions(row, index));
          row.append(td);
        }
      }
    });

    function filter(term) {
      var q = (term || '').trim().toLowerCase();
      var shown = 0;
      rows.forEach(function (row) {
        var hit = !q || row.textContent.toLowerCase().indexOf(q) !== -1;
        row.hidden = !hit;
        if (hit) shown++;
      });
      if (countEl) countEl.textContent = shown + ' / ' + rows.length;
      return shown;
    }

    Array.prototype.forEach.call(table.querySelectorAll('thead th'), function (th, i) {
      if (th.querySelector('.sort-ind')) return;
      th.classList.add('sortable');
      th.append(el('span', 'sort-ind', ''));
      th.addEventListener('click', function () {
        var asc = th.dataset.dir !== 'asc';
        table.querySelectorAll('thead th').forEach(function (o) { o.dataset.dir = ''; o.querySelector('.sort-ind').textContent = ''; });
        th.dataset.dir = asc ? 'asc' : 'desc';
        th.querySelector('.sort-ind').textContent = asc ? '▲' : '▼';
        rows.slice().sort(function (a, b) {
          var av = (a.children[i] ? a.children[i].textContent : '').trim();
          var bv = (b.children[i] ? b.children[i].textContent : '').trim();
          var an = parseFloat(av.replace(/[^0-9.]/g, ''));
          var bn = parseFloat(bv.replace(/[^0-9.]/g, ''));
          var cmp = (!isNaN(an) && !isNaN(bn)) ? an - bn : av.localeCompare(bv);
          return asc ? cmp : -cmp;
        }).forEach(function (r) { tbody.append(r); });
      });
    });

    filter('');
    return { filter: filter, rows: rows };
  }

  /* ============ 4. modal ============ */
  var modal = null;
  function ensureModal() {
    if (modal) return modal;
    modal = el('dialog', 'grid-modal');modal.addEventListener('close',()=>modal.classList.remove('open'));
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    var card = el('div', 'grid-modal-card');
    var head = el('div', 'grid-modal-head');
    var title = el('h3', '', '');
    var close = el('button', 'icon');
    close.type = 'button';
    close.setAttribute('aria-label', tr('Close', 'إغلاق'));
    close.append(icon('icon-close'));
    close.onclick = function () { modal.close(); };
    head.append(title, close);
    var body = el('div', 'grid-modal-body');
    var foot = el('div', 'grid-modal-foot');
    var cancel = el('button', 'button ghost small', tr('Close', 'إغلاق'));
    cancel.type = 'button';
    cancel.onclick = function () { modal.close(); };
    foot.append(cancel);
    card.append(head, body, foot);
    modal.append(card);
    modal.addEventListener('click', function (e) { if (e.target === modal) modal.close(); });
    document.body.append(modal);
    modal.titleEl = title;
    modal.bodyEl = body;
    modal.footEl = foot;
    return modal;
  }

  function kv(pairs) {
    var dl = el('dl', 'kv');
    pairs.forEach(function (p) {
      dl.append(el('dt', '', p[0]));
      var dd = el('dd', '', '');
      if (p[1] instanceof Node) dd.append(p[1]); else dd.textContent = p[2] === undefined ? String(p[1]) : String(p[2]);
      dl.append(dd);
    });
    return dl;
  }

  function openModal(title, bodyNode, actionNodes, alertText) {
    var m = ensureModal();
    m.titleEl.textContent = title;
    m.bodyEl.replaceChildren();
    if (alertText) m.bodyEl.append(el('p', 'modal-alert', alertText));
    m.bodyEl.append(bodyNode);
    m.footEl.replaceChildren();
    var cancel = el('button', 'button ghost small', tr('Close', 'إغلاق'));
    cancel.type = 'button';
    cancel.onclick = function () { m.close(); };
    m.footEl.append(cancel);
    (actionNodes || []).forEach(function (n) { m.footEl.append(n); });
    m.classList.add('open');if(!m.open)m.showModal();
    return m;
  }

  function labeled(labelText, node) {
    var wrap = el('div');
    var l = document.createElement('label');
    l.textContent = labelText;
    wrap.append(l, node);
    return wrap;
  }

  /* ============ 5. grids for admin sections ============ */
  var NOT_AVAILABLE = tr('Not available yet', 'غير متاح بعد');

  async function openAdminAccountRemoval(user) {
    const endpoint='/api/admin/users/'+user.id;
    let removal;
    try {
      removal=await api(endpoint+'/removal');
    } catch(error) {
      apiMessage('adminUserMessage',error.message,true);
      return;
    }

    const body=document.createElement('section');
    const summary=textElement('p',tr(
      'Active projects: '+removal.active_projects,
      'المشاريع النشطة: '+removal.active_projects
    ));
    body.append(summary);
    if(removal.active_payments){
      body.append(textElement('p',tr('This account has a pending payment or an active paid subscription.',
        'لدى هذا الحساب طلب دفع قائم أو اشتراك مدفوع سارٍ.')));
    }

    const archive=removal.outcome==='archived';
    const release=removal.outcome==='identity_released';
    const info=archive
      ? tr('This account cannot be deleted. Archiving keeps the records and allows account recovery.',
           'لا يمكن حذف هذا الحساب. الأرشفة تحفظ سجلاته وتتيح استرجاعه.')
      : release
        ? tr('Account access and sign-in details will be removed permanently. Archived records will be kept.',
             'ستُزال بيانات الدخول وإمكانية الوصول نهائيًا، مع الاحتفاظ بالسجلات السابقة.')
        : tr('This account can be deleted permanently now.', 'يمكن حذف هذا الحساب نهائيًا الآن.');
    const feedback=textElement('p','','manage-identity-removal-feedback');
    feedback.setAttribute('role','alert');
    body.append(textElement('p',info),feedback);

    const button=textElement('button',archive
      ? (user.status==='archived' ? tr('Already archived','الحساب مؤرشف') : tr('Archive account','أرشفة الحساب'))
      : release ? tr('Remove account access permanently','إزالة الدخول نهائيًا') : tr('Delete customer permanently','حذف العميل نهائيًا'),
      archive?'button ghost small':'button danger small');
    button.type='button';
    button.disabled=archive&&user.status==='archived';
    button.onclick=async()=>{
      button.disabled=true;
      try {
        if(archive){
          if(!await window.confirmAction(tr('Archive '+user.username+' and preserve the account records?',
            'هل تؤكد أرشفة '+user.username+' مع الاحتفاظ بسجلات الحساب؟')))return;
        }else{
          const typed=await window.requestInput(tr(
            'This cannot be undone. Type the current username to confirm: '+user.username,
            'هذا الإجراء نهائي. اكتب اسم المستخدم لتأكيده: '+user.username
          ));
          if(typed===null)return;
          if(typed!==user.username){
            feedback.textContent=tr('Username confirmation did not match.','اسم المستخدم المُدخل لا يطابق المطلوب.');
            return;
          }
        }
        const result=await api(endpoint+'/delete-permanently',{
          method:'POST',body:JSON.stringify({confirm_username:user.username,confirmation:'DELETE PERMANENTLY',
            expected_outcome:removal.outcome})
        });
        const message=result.outcome==='archived'
          ? tr('Customer archived.','تمت أرشفة حساب العميل.')
          : result.outcome==='identity_released'
            ? tr('Account access removed. Historical records were kept.','تمت إزالة الدخول، مع الاحتفاظ بالسجلات السابقة.')
            : tr('Customer deleted permanently.','حُذف العميل نهائيًا.');
        modal.close();
        await gridUsers();
        apiMessage('adminUserMessage',message);
      }catch(error){
        if(!modal.open){
          apiMessage('adminUserMessage',error.message,true);
          return;
        }
        feedback.textContent=error.detail?.code==='customer_removal_changed'
          ? tr('Account data changed. Close this window and review the removal again.',
               'تغيّرت حالة الحساب. أغلق هذه النافذة وافتح إجراء الحذف من جديد.')
          : error.message;
      }finally{
        button.disabled=false;
      }
    };
    const modal=openModal(tr('Manage account · '+user.username,'إدارة الحساب · '+user.username),body,[button]);
  }

  async function activatePendingCustomer(user) {
    const confirmed = await window.confirmAction(tr(
      'Activate ' + user.username + ' without confirming ownership of their email address?',
      'تفعيل حساب ' + user.username + ' دون التحقق من ملكية البريد الإلكتروني؟'
    ));
    if (!confirmed) return;
    try {
      await api('/api/admin/users/' + user.id + '/activate-without-email', {method:'POST'});
      apiMessage('adminUserMessage', tr('Account activated without email verification.', 'تم تفعيل الحساب دون التحقق من البريد.'));
      await gridUsers();
    } catch (error) { apiMessage('adminUserMessage', error.message, true); }
  }

  async function openCustomerResources(user) {
    try {
      const endpoint='/api/admin/users/'+user.id+'/resources';
      const state=await api(endpoint), p=state.active?state.requested:{};
      const e=state.effective;
      const fields=[
        {name:'storage_mb',type:'number',min:1,max:250,required:true,value:String(p.storage_mb??250),label:tr('Storage MiB','التخزين MiB')},
        {name:'upload_mb',type:'number',min:1,max:250,required:true,value:String(p.upload_mb??150),label:tr('Upload MiB','الرفع MiB')},
        {name:'preview_mb',type:'number',min:1,max:100,required:true,value:String(p.preview_mb??100),label:tr('Requested preview MiB (worker currently 50)','المعاينة المطلوبة MiB (العامل حالياً 50)')},
        {name:'ram_mb',type:'number',min:256,max:768,required:true,value:String(p.ram_mb??768),label:tr('Requested RAM MiB (worker fixed)','الذاكرة المطلوبة MiB (العامل ثابت)')},
        {name:'packages',type:'number',min:1,max:640,required:true,value:String(p.packages??500),label:tr('Package count','عدد المكتبات')},
        {name:'days',type:'number',min:1,max:3650,required:true,value:'30',label:tr('Days from save','الأيام من تاريخ الحفظ')},
        {name:'reason',value:state.reason||'paid',label:tr('Reason (record only, does not charge)','السبب (توثيق فقط دون تحصيل)'),options:[{value:'paid',label:tr('Paid upgrade','ترقية مدفوعة')},{value:'gift',label:tr('Gift','هدية')},{value:'test',label:tr('Test','تجربة')}]}
      ];
      const summary=tr('Effective storage / upload / preview: ','التخزين / الرفع / المعاينة الفعلية: ')+e.storage_mb+' / '+e.upload_mb+' / '+e.preview_mb+' MiB';
      const result=await window.requestForm(tr('Manage resources','إدارة الموارد')+' · '+user.username+' · '+summary,fields,tr('Save grant','حفظ الترقية'));
      if(!result)return;
      for(const key of ['storage_mb','upload_mb','preview_mb','ram_mb','packages','days'])result[key]=Number(result[key]);
      const updated=await api(endpoint,{method:'PUT',body:JSON.stringify(result)});
      toast(tr('Grant saved. XFS and proxy still require verification; preview worker caps remain.','تم حفظ الترقية. يلزم التحقق من XFS وحد الرفع عبر Nginx؛ حدود عامل المعاينة باقية.'));
      await gridUsers();
    }catch(error){toast(error.message);}
  }
  async function revokeCustomerResources(user){
    if(!await window.confirmAction(tr('Remove resource grant? Files will not be deleted.','إلغاء ترقية الموارد؟ لن تُحذف الملفات.')))return;
    try{await api('/api/admin/users/'+user.id+'/resources',{method:'DELETE'});await gridUsers();toast(tr('Grant removed','أُلغيت الترقية'));}catch(error){toast(error.message);}
  }
  async function openCustomerPlanForm(user) {
    try {
      const plans = (await api('/api/admin/plans')).filter(plan => plan.active);
      const empty = user ? tr('Remove administrative plan', 'إلغاء الخطة الممنوحة')
                         : tr('Standard free trial', 'التجربة المجانية');
      const planFields = [
        {name:'plan_id', label:tr('Plan access', 'صلاحية الخطة'), value:String(user?.admin_plan_id || 'none'),
         options:[{value:'none',label:empty}, ...plans.map(plan=>({value:String(plan.id),label:plan.name}))]},
        {name:'plan_days', type:'number', min:1, max:3650,
         label:tr('Days of access (blank uses the plan duration)', 'مدة الوصول بالأيام (فارغ لاستخدام مدة الخطة)')},
      ];
      const accountFields = [
        {name:'username',label:tr('Username','اسم المستخدم'),minLength:6,maxLength:50,required:true},
        {name:'email',label:tr('Email','البريد الإلكتروني'),type:'email',required:true},
        {name:'password',label:tr('Initial password (number and symbol required)','كلمة المرور الأولى (تتضمن رقمًا ورمزًا)'),
         type:'password',minLength:8,maxLength:128,required:true},
        {name:'postal_code',label:tr('Dialing code','مفتاح الاتصال الدولي'),value:'+967',required:true},
        {name:'phone',label:tr('Phone','الهاتف'),type:'tel',minLength:6,required:true},
      ];
      const fields = user ? planFields : [...accountFields,...planFields];
      const title = user ? tr('Manage plan access','إدارة صلاحية الخطة')+' · '+user.username
                         : tr('Create active customer','إنشاء حساب عميل نشط');
      const result = await window.requestForm(title, fields, user ? tr('Save','حفظ') : tr('Create customer','إنشاء حساب عميل'));
      if (!result) return;
      result.plan_id = result.plan_id === 'none' ? null : Number(result.plan_id);
      result.plan_days = result.plan_days ? Number(result.plan_days) : null;
      await api(user ? '/api/admin/users/'+user.id+'/admin-plan' : '/api/admin/users', {
        method:user?'PUT':'POST', body:JSON.stringify(result),
      });
      apiMessage('adminUserMessage',user ? tr('Plan access updated.','تم تحديث صلاحية الخطة.')
                                         : tr('Customer created and activated.','تم إنشاء حساب العميل وتفعيله.'));
      await gridUsers();
    } catch (error) { apiMessage('adminUserMessage',error.message,true); }
  }
  document.getElementById('adminCreateCustomer').onclick = () => openCustomerPlanForm(null);

  async function gridUsers() {
    var list = await api('/api/admin/users');
    var body = document.getElementById('adminUsersBody');
    body.replaceChildren();
    list.forEach(function (u) {
      var row = document.createElement('tr');
      row.append(el('td', '', u.username), el('td', '', u.email));
      var roleTd = el('td');
      var select = document.createElement('select');
      select.className = 'admin-role-select';
      ADMIN_ROLES.forEach(function (r) {
        var o = document.createElement('option');
        o.value = r; o.textContent = r;
        if (r === u.role) o.selected = true;
        select.append(o);
      });
      select.disabled=currentUser.role!=='owner'||u.id===currentUser.id||u.role==='owner'||u.status==='pending_email';select.onchange = function () { adminPatchUser(u.id, { role: select.value }); };
      roleTd.append(select);
      row.append(roleTd);
      row.append(el('td', '', statusText(u.status)));
      row.append(el('td', '', u.trial_remaining_days + ' ' + tr('days', 'يوم')));
      row.append(el('td', '', fmtDate(u.trial_ends_at)));
      row.append(el('td', '', u.admin_plan
        ? u.admin_plan+' · '+tr('Administrative grant','منح إداري')+' · '+fmtDate(u.admin_plan_ends_at)
        : u.plan || tr('Not assigned', 'غير محدد')));
      row.append(el('td', '', u.last_login_at ? new Date(u.last_login_at).toLocaleString() : tr('Never', 'أبدًا')));
      row.append(el('td', '', fmtDate(u.created_at)));
      row.append(el('td', '', (u.projects_count || 0) + ' / ' + (u.workspaces_count || 0)));
      body.append(row);
    });

    enhanceGrid(body, {
      actions: function (row) {
        var u = list[Number(row.dataset.rowId)];
        const actions = cellActions([
          ['icon-eye', tr('View details', 'عرض التفاصيل'), function () { openUserModal(u, false); }],
          ['icon-edit', tr('Edit user', 'تعديل المستخدم'), function () { openUserModal(u, true); }],
          ['icon-close', u.status==='active'?tr('Suspend','تعليق'):tr('Activate','تفعيل'), function(){return adminPatchUser(u.id,{status:u.status==='active'?'suspended':'active'});},u.id===currentUser.id||u.role==='owner'||u.status==='pending_email'||['archived','identity_released'].includes(u.status)||(currentUser.role!=='owner'&&u.role==='admin')],
          ['icon-plus',tr('Extend trial','تمديد التجربة'),async function(){var value=await window.requestInput(tr('Trial days','أيام التجربة'),'10');if(value===null)return;var days=Number(value);if(!Number.isInteger(days)||days<0||days>3650){toast(tr('Invalid days','عدد أيام غير صالح'));return;}await adminPatchUser(u.id,{trial_days:days});}],
          ['icon-trash',tr('Remove customer account','إزالة حساب العميل'),function(){openAdminAccountRemoval(u);},u.id===currentUser.id||['admin','owner'].includes(u.role)||u.status==='identity_released'],
        ]);
        if (u.status === 'pending_email' && u.role === 'customer') {
          const activate = el('button', 'button small', tr('Activate without email verification', 'تفعيل دون تحقق البريد'));
          activate.type = 'button';
          activate.onclick = async () => {
            activate.disabled = true;
            try { await activatePendingCustomer(u); }
            finally { activate.disabled = false; }
          };
          actions.prepend(activate);
        }
        if (u.status === 'active' && u.role === 'customer') {
          const plan = el('button', 'button small', tr('Plan access', 'صلاحية الخطة'));
          plan.type = 'button';
          plan.onclick = () => openCustomerPlanForm(u);
          actions.prepend(plan);
          const resources=el('button','button small',tr('Manage resources','إدارة الموارد'));
          resources.type='button';resources.onclick=()=>openCustomerResources(u);actions.prepend(resources);
          const revoke=el('button','button ghost small',tr('Revoke resources','إلغاء ترقية الموارد'));
          revoke.type='button';revoke.onclick=()=>revokeCustomerResources(u);actions.append(revoke);
        }
        return actions;
      },
    });
  }

  async function openUserModal(u, editable) {
    var pairs = [
      [tr('Username', 'اسم المستخدم'), u.username],
      [tr('Email', 'البريد'), u.email],
      [tr('Role', 'الدور'), u.role],
      [tr('Status', 'الحالة'), statusText(u.status)],
      [tr('Plan', 'الخطة'), u.plan || tr('Not assigned', 'غير محدد')],
      [tr('Trial remaining', 'مدة التجربة المتبقية'), u.trial_remaining_days + ' ' + tr('days', 'يوم')],
      [tr('Trial end', 'نهاية التجربة'), fmtDate(u.trial_ends_at)],
      [tr('Last login', 'آخر دخول'), u.last_login_at ? new Date(u.last_login_at).toLocaleString() : tr('Never', 'أبدًا')],
      [tr('Projects / Workspaces', 'المشاريع / مساحات العمل'), (u.projects_count || 0) + ' / ' + (u.workspaces_count || 0)],
    ];
    if (!editable) {
      openModal(u.username, kv(pairs), [], tr('Editing is available from the edit icon.', 'التعديل متاح من أيقونة التعديل.'));
      return;
    }
    var roleSel = document.createElement('select');
    ADMIN_ROLES.forEach(function (r) {
      var o = document.createElement('option'); o.value = r; o.textContent = r;
      if (r === u.role) o.selected = true;
      roleSel.append(o);
    });
    roleSel.disabled=currentUser.role!=='owner'||u.id===currentUser.id||u.role==='owner'||u.status==='pending_email';
    var statusSel = document.createElement('select');
    const pendingActivation = u.status === 'pending_email';
    statusSel.disabled = pendingActivation;
    (pendingActivation ? ['pending_email'] : ['active', 'suspended']).forEach(function (r) {
      var o = document.createElement('option'); o.value = r; o.textContent = statusText(r);
      if (r === u.status) o.selected = true;
      statusSel.append(o);
    });
    var trialIn = document.createElement('input');
    trialIn.type = 'number'; trialIn.min = '0'; trialIn.max = '3650'; trialIn.value = '0';
    var body = el('div'),profileFields={};
    for(const [key,en,ar,type] of [['username','Username','اسم المستخدم','text'],['email','Email','البريد الإلكتروني','email'],['phone','Phone (international)','الهاتف الدولي','tel'],['postal_code','Postal / calling code','الرمز البريدي / رمز البلد','text']]){
      const input=document.createElement('input');input.type=type;input.value=u[key]||'';input.required=true;input.name=key;
      input.maxLength=key==='username'?50:key==='email'?254:key==='phone'?30:24;
      profileFields[key]=input;body.append(labeled(tr(en,ar),input));
    }
    for(const [key,en,ar,options] of [['preferred_language','Language','اللغة',['ar','en']],['preferred_theme','Theme','المظهر',['light','dark']]]){
      const input=document.createElement('select');input.name=key;for(const value of options){const option=document.createElement('option');option.value=option.textContent=value;input.append(option);}input.value=u[key]||options[0];profileFields[key]=input;body.append(labeled(tr(en,ar),input));
    }
    body.append(kv([[tr('Location','الموقع'),[u.country,u.region,u.city].filter(Boolean).join(' / ')||'—'],[tr('Created','تاريخ الإنشاء'),fmtDate(u.created_at)],[tr('Last login','آخر دخول'),fmtDate(u.last_login_at)],[tr('Projects / Workspaces','المشاريع / مساحات العمل'),(u.projects_count||0)+' / '+(u.workspaces_count||0)]]));
    const locationInputs={};
    for(const [key,en,ar] of [['country_id','Country','الدولة'],['region_id','Region','المحافظة'],['city_id','City','المدينة']]){const select=document.createElement('select');select.name=key;const option=document.createElement('option');option.value=u[key]||'';option.textContent=u[key.replace('_id','')]||tr('Not assigned','غير محدد');select.append(option);select.disabled=true;locationInputs[key]=select;body.append(labeled(tr(en,ar),select));}
    async function loadLocation(key,path,selected){const select=locationInputs[key];select.disabled=true;const entries=path?await api(path):[];select.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent=tr('Not assigned','غير محدد');select.append(empty);for(const entry of entries){const option=document.createElement('option');option.value=entry.id;option.textContent=entry.name;select.append(option);}if(selected&&!entries.some(entry=>String(entry.id)===String(selected))){const current=document.createElement('option');current.value=selected;current.textContent=u[key.replace('_id','')]||String(selected);select.append(current);}select.value=selected||'';select.disabled=false;}
    locationInputs.country_id.onchange=async()=>{try{await loadLocation('region_id',locationInputs.country_id.value?'/api/locations/countries/'+locationInputs.country_id.value+'/regions':null,null);await loadLocation('city_id',null,null);}catch(error){toast(error.message);}};
    locationInputs.region_id.onchange=async()=>{try{await loadLocation('city_id',locationInputs.region_id.value?'/api/locations/regions/'+locationInputs.region_id.value+'/cities':null,null);}catch(error){toast(error.message);}};
    var planSel=document.createElement('select');const currentPlan=document.createElement('option');currentPlan.value=u.admin_plan_id||'';currentPlan.textContent=u.admin_plan||tr('No administrative plan','لا توجد خطة ممنوحة');planSel.append(currentPlan);planSel.disabled=true;body.append(labeled(tr('Administrative plan','الخطة الممنوحة من الإدارة'),planSel));
    body.append(
      labeled(tr('Role', 'الدور'), roleSel),
      labeled(tr('Status', 'الحالة'), statusSel),
      labeled(tr('Extend trial by days', 'تمديد التجربة بالأيام'), trialIn)
    );
    var save = el('button', 'button small', tr('Save', 'حفظ'));
    save.type = 'button';
    save.onclick = async function () {
      save.disabled = true;
      var days=Number(trialIn.value);if(!Number.isInteger(days)||days<0||days>3650){save.disabled=false;toast(tr('Invalid days','عدد أيام غير صالح'));return;}
      if(!Array.from(Object.values(profileFields)).every(input=>input.reportValidity())){save.disabled=false;return;}
      var patch={};if(statusSel.value!==u.status)patch.status=statusSel.value;if(days>0)patch.trial_days=days;
      for(const [key,input] of Object.entries(profileFields)){if(input.value!==String(u[key]||''))patch[key]=input.value;}
      for(const [key,input] of Object.entries(locationInputs)){if(!input.disabled&&String(u[key]||'')!==input.value)patch[key]=input.value?Number(input.value):null;}
      if(!planSel.disabled&&String(u.admin_plan_id||'')!==planSel.value)patch.plan_id=planSel.value?Number(planSel.value):null;
      if(!roleSel.disabled && roleSel.value!==u.role)patch.role=roleSel.value;
      try{if(await adminPatchUser(u.id,patch))modal.close();}catch(error){toast(error.message);}finally{save.disabled=false;}
    };
    openModal(tr('Edit user', 'تعديل المستخدم') + ' · ' + u.username, body, [save]);
    try{await loadLocation('country_id','/api/locations/countries',u.country_id);await loadLocation('region_id',u.country_id?'/api/locations/countries/'+u.country_id+'/regions':null,u.region_id);await loadLocation('city_id',u.region_id?'/api/locations/regions/'+u.region_id+'/cities':null,u.city_id);}catch(error){body.append(el('p','',tr('Location lookup unavailable; existing values are preserved.','تعذر تحميل المواقع؛ تُحفظ القيم الحالية.')));}
    try{const plans=await api('/api/admin/plans');planSel.replaceChildren();const empty=document.createElement('option');empty.value='';empty.textContent=tr('Not assigned','غير محدد');planSel.append(empty);for(const plan of plans.filter(plan=>plan.active)){const option=document.createElement('option');option.value=plan.id;option.textContent=plan.name;planSel.append(option);}planSel.value=u.admin_plan_id||'';planSel.disabled=u.role!=='customer'||u.status!=='active'||!Array.from(planSel.options).some(option=>option.value===String(u.admin_plan_id||''));}catch(error){body.append(el('p','',tr('Plan lookup unavailable; existing plan will be preserved.','تعذر تحميل الخطط؛ ستُحفظ الخطة الحالية.')));}

  }

  async function gridPlans() {
    var plans = await api('/api/admin/plans', { cache: 'no-store' });
    var body = document.getElementById('adminPlansBody');
    body.replaceChildren();
    plans.forEach(function (plan) {
      var row = document.createElement('tr');
      row.append(el('td', '', plan.code), el('td', '', plan.name), el('td', '', money(plan.price_cents)),
        el('td', '', plan.duration_days), el('td', '', plan.storage_mb), el('td', '', plan.active ? tr('Yes', 'نعم') : tr('No', 'لا')));
      body.append(row);
    });
    enhanceGrid(body, {
      actions: function (row) {
        var plan = plans[Number(row.dataset.rowId)];
        return cellActions([
          ['icon-eye', tr('View plan', 'عرض الخطة'), function () {
            openModal(plan.name, kv([
              [tr('Code', 'الرمز'), plan.code], [tr('Name', 'الاسم'), plan.name],
              [tr('Price (USD cents)', 'السعر (سنت)'), String(plan.price_cents)],
              [tr('Days', 'الأيام'), String(plan.duration_days)],
              [tr('Storage (MiB)', 'التخزين (MiB)'), String(plan.storage_mb)],
              [tr('Description', 'الوصف'), planDescription(plan)],
              [tr('Active', 'نشط'), plan.active ? tr('Yes', 'نعم') : tr('No', 'لا')],
              [tr('Sort order', 'ترتيب العرض'), String(plan.sort_order)],
            ]), []);
          }],
          ['icon-edit', tr('Edit plan', 'تعديل الخطة'), function () { openPlanModal(plan); }],
          [plan.active ? 'icon-stop' : 'icon-plus', plan.active ? tr('Deactivate plan', 'إيقاف الخطة') : tr('Activate plan', 'تفعيل الخطة'), async function () {
            try {
              await api('/api/admin/plans/' + plan.id, { method: 'PATCH', body: JSON.stringify({ active: !plan.active }) });
              await gridPlans();
              await renderPricing();
            } catch (error) { toast(error.message); }
          }],
          ['icon-trash', tr('Delete inactive plan', 'حذف الخطة الموقوفة'), async function () {
            if (!window.confirm(tr('Permanently delete this inactive plan?', 'حذف هذه الخطة الموقوفة نهائيًا؟'))) return;
            try {
              await api('/api/admin/plans/' + plan.id, { method: 'DELETE' });
              await gridPlans();
              await renderPricing();
            } catch (error) { toast(error.message); }
          }, plan.active],

        ]);
      },
    });
    var host = body.closest('.datagrid');
    var note = document.getElementById('adminPlansPublishNote');
    if (!note) { note = el('div', 'grid-note'); note.id = 'adminPlansPublishNote'; host.append(note); }
    var activeCount = plans.filter(function (p) { return p.active; }).length;
    note.textContent = tr('Published from this table to the landing page and client billing. Active offers: ', 'نُشر من هذا الجدول إلى صفحة الهبوط وفوترة العميل. العروض النشطة: ') +
      activeCount + ' / ' + plans.length;
  }

  function openPlanModal(plan) {
    var nameIn = document.createElement('input'); nameIn.value = plan.name;
    var priceIn = document.createElement('input'); priceIn.type = 'number'; priceIn.min = '0'; priceIn.value = String(plan.price_cents);
    var daysIn = document.createElement('input'); daysIn.type = 'number'; daysIn.min = '1'; daysIn.max = '3650'; daysIn.value = String(plan.duration_days);
    var storageIn = document.createElement('input'); storageIn.type = 'number'; storageIn.min = '1'; storageIn.max = '1048576'; storageIn.required = true; storageIn.value = String(plan.storage_mb);
    const previewInputs=[['preview_max_packages','packages',640,tr('Preview packages','عدد حزم المعاينة')],
      ['preview_max_mib','mib',40,tr('Preview packages size (MiB)','حجم حزم المعاينة (MiB)')]].map(([field,key,max,label])=>{
      const input=document.createElement('input');
      input.type='number';input.min='1';input.max=String(max);input.step='1';
      input.value=plan[field]??'';
      input.placeholder=tr('Automatic','تلقائي')+' · '+String(plan.preview_dependency_limits[key]);
      return {field,input,label};
    });
    var arDescription = document.createElement('textarea');
    arDescription.dir = 'rtl';
    arDescription.maxLength = 2000;
    arDescription.rows = 3;
    arDescription.value = plan.description_ar || '';
    var enDescription = document.createElement('textarea');
    enDescription.dir = 'ltr';
    enDescription.maxLength = 2000;
    enDescription.rows = 3;
    enDescription.value = plan.description_en || '';
    var activeSel = document.createElement('select');
    [[true, tr('Active', 'نشط')], [false, tr('Inactive', 'غير نشط')]].forEach(function (p) {
      var o = document.createElement('option'); o.value = String(p[0]); o.textContent = p[1];
      if (p[0] === plan.active) o.selected = true;
      activeSel.append(o);
    });
    var body = el('div');
    body.append(labeled(tr('Name', 'الاسم'), nameIn), labeled(tr('Price (USD cents)', 'السعر (سنت)'), priceIn),
      labeled(tr('Duration days', 'المدة بالأيام'), daysIn),
      labeled(tr('Storage (MiB)', 'التخزين (MiB)'), storageIn),
      ...previewInputs.map(({input,label})=>labeled(label,input)),
      labeled(tr('Arabic plan description', 'وصف الخطة بالعربية'), arDescription),
      labeled(tr('English plan description', 'وصف الخطة بالإنجليزية'), enDescription),
      labeled(tr('Status', 'الحالة'), activeSel));
    var save = el('button', 'button small', tr('Save', 'حفظ'));
    save.type = 'button';
    save.onclick = async function () {
      if (!storageIn.reportValidity()||previewInputs.some(({input})=>!input.reportValidity())) return;
      save.disabled = true;
      try {
        await api('/api/admin/plans/' + plan.id, {
          method: 'PATCH',
          body: JSON.stringify({
            name: nameIn.value, price_cents: Number(priceIn.value),
            duration_days: Number(daysIn.value), storage_mb: Number(storageIn.value),
            ...Object.fromEntries(previewInputs.map(({field,input})=>[field,input.value===''?null:Number(input.value)])),
            description_ar: arDescription.value, description_en: enDescription.value,
            active: activeSel.value === 'true',
          }),
        });
        toast(tr('Plan updated', 'تم تحديث الخطة'));
        modal.close();
        await gridPlans();
        await renderPricing();
      } catch (e) { toast(e.message); }
      save.disabled = false;
    };
    openModal(tr('Edit plan', 'تعديل الخطة') + ' · ' + plan.code, body, [save]);
  }

  async function gridBilling() {
    await loadAdminBilling();
    enhanceGrid(document.getElementById('adminSubscriptionsBody'));

  }

  var prevOverview = ADMIN_LOADERS.overview;
  ADMIN_LOADERS.overview = async function () {
    await prevOverview();
    enhanceGrid(document.getElementById('adminIntegrationsBody'), { readonly: tr('Integration status comes from the server.', 'حالة التكامل من الخادم.') });
  };
  ADMIN_LOADERS.users = gridUsers;
  ADMIN_LOADERS.plans = gridPlans;
  ADMIN_LOADERS.billing = gridBilling;

  var prevAccount = ADMIN_LOADERS.account;
  ADMIN_LOADERS.account = async function () {
    await prevAccount();
    var panel = document.getElementById('adminAccountPanel');
    if (panel) panel.append(signOutRow());
  };

  /* client profile: sign-out row inside the account + security panels */
  function clientAccountHost() {
    return document.querySelector('[data-client-panel="account"] .settings-list:last-of-type') ||
      document.querySelector('[data-client-panel="account"] .settings-list');
  }
  var prevClientAccount = CLIENT_LOADERS.account;
  CLIENT_LOADERS.account = async function () {
    await prevClientAccount();
    var host = clientAccountHost();
    var accountPanel=document.querySelector('[data-client-panel=account]');if(accountPanel&&!accountPanel.querySelector('[data-signout]')){var signout=signOutRow();signout.classList.add('account-signout');accountPanel.append(signout);}
    var info = document.querySelector('[data-client-panel="account"] .settings-list');
    if (info && !info.querySelector('[data-edit-profile]')) {
      var edit = el('button', 'button ghost small');
      edit.type = 'button';
      edit.setAttribute('data-edit-profile', '');
      edit.textContent = tr('Edit profile', 'تعديل الملف');
      edit.onclick = async function () { await window.editProfileForm(); };
      var editRow=el('div','signout-row');editRow.append(edit);info.append(editRow);
    }
  };
  var prevClientSecurity = CLIENT_LOADERS.security;
  CLIENT_LOADERS.security = async function () {
    await prevClientSecurity();
    var panel = document.getElementById('clientSecurityPanel');
    if (panel && !panel.querySelector('[data-signout]')) panel.append(signOutRow());
  };

  function managementHost(root,id){var host=document.getElementById(id);if(!host){host=textElement('div');host.id=id;root.append(host)}return host;}
  const billingLoader=CLIENT_LOADERS.billing;
  CLIENT_LOADERS.billing=async function(){await billingLoader();await window.renderManagement(managementHost(document.querySelector('[data-client-panel="billing"]'),'clientBillingMethods'),'billing');};
  function refreshPlanSurfaces() {
    if (document.hidden) return;
    if (document.getElementById('landing')?.classList.contains('active')) renderPricing();
    if (currentUser && !admin() && document.getElementById('clientPage')?.classList.contains('active') && clientView === 'billing') {
      loadClientBilling().catch(function () {});
    }
  }
  document.addEventListener('visibilitychange', refreshPlanSurfaces);
  window.addEventListener('focus', refreshPlanSurfaces);
  window.setInterval(refreshPlanSurfaces, 30000);
  CLIENT_LOADERS.github=function(){return window.renderManagement(document.getElementById('clientGithubPanel'),'connections');};
  const aiLoader=CLIENT_LOADERS.ai;
  CLIENT_LOADERS.ai=async function(){await aiLoader();await window.renderManagement(managementHost(document.getElementById('clientAiPanel'),'clientProviderSettings'),'providers');};
  CLIENT_LOADERS.security=function(){return window.renderManagement(document.getElementById('clientSecurityPanel'),'security');};
  const accountLoader=CLIENT_LOADERS.account;
  CLIENT_LOADERS.account=async function(){await accountLoader();const host=managementHost(document.querySelector('[data-client-panel="account"]'),'clientAccountActivity');await window.renderManagement(host,'logs');const lifecycle=managementHost(document.querySelector('[data-client-panel="account"]'),'clientAccountLifecycle');if(lifecycle.parentElement.tagName!=='DETAILS'){const details=textElement('details','','account-sensitive');details.append(textElement('summary',tr('Suspend or request deletion','تعليق الحساب أو طلب حذفه')));lifecycle.before(details);details.append(lifecycle);}await window.renderManagement(lifecycle,'lifecycle');const signout=document.querySelector('[data-client-panel=account] .account-signout');if(signout)document.querySelector('[data-client-panel=account]').append(signout);};

  // Administrative finance CRUD; uses existing billing/profiles APIs and the
  // existing authenticated admin routes. Never modifies customer checkout UI.
  let afShowArchived=false,afReportsShowArchived=false;
  const afOrderView={query:'',status:'all',page:1,size:10};
  const afBtn=(name,run,cls='button ghost small')=>{
    const b=el('button',cls,name);b.type='button';
    b.onclick=async()=>{b.disabled=true;try{await run();}catch(error){toast(error.message||String(error));}finally{b.disabled=false;}};
    return b;
  };
  const afInput=(root,title,value='',kind='text')=>{
    const input=document.createElement(kind==='textarea'?'textarea':'input');
    if(kind!=='textarea')input.type=kind;
    input.value=value===undefined||value===null?'':String(value);
    root.append(labeled(title,input));return input;
  };
  const afActionBar=()=>el('div','manage-actions');
  const afUnavailable=(label,reason)=>{
    const button=afBtn(label,()=>openModal(label,el('p','',reason)));
    button.classList.add('finance-unavailable');button.title=reason;
    button.setAttribute('aria-label',label+' — '+reason);
    return button;
  };
  const afReload=()=>ADMIN_LOADERS.billing();
  const afConfirm=(en,ar)=>window.confirmAction(tr(en,ar));
  async function afArchiveRecord(kind,id,note){
    if(!await afConfirm('Archive this record from the current list? It remains recoverable through Show archived. No payment or refund is issued.',
      'أرشفة السجل وإخفاؤه من القائمة الحالية؟ يمكن استعادته من عرض المؤرشف. لن يتم تحصيل أو استرداد أي أموال.'))return;
    await api('/api/admin/finance/notes/'+kind+'/'+id,{
      method:'PUT',body:JSON.stringify({note:note?.note||'',archived:true})});
    await afReload();
  }
  async function afCancelSubscription(id){
    if(!await afConfirm('Cancel and suspend this subscription access? Payment history and paid dates remain; no refund is issued.',
      'تأكيد إلغاء الاشتراك وإيقاف صلاحيته؟ تبقى المعاملات والتواريخ المدفوعة محفوظة؛ لن يتم إصدار استرداد مالي.'))return;
    await api('/api/admin/finance/subscriptions/'+id+'/cancel',{
      method:'POST',body:JSON.stringify({confirmation:'CANCEL SUBSCRIPTION'})});
    await afReload();
  }
  async function afToggleSubscription(id,suspended){
    if(!await afConfirm(suspended?'Restore this customer subscription access?':'Suspend this customer subscription access without changing the paid end date?',
      suspended?'هل تريد تنشيط صلاحية الاشتراك؟':'هل تريد تعليق صلاحية الاشتراك دون تغيير تاريخ انتهاء الفترة المدفوعة؟'))return;
    await api('/api/admin/finance/subscriptions/'+id+'/suspend',{
      method:'POST',body:JSON.stringify({suspended:!suspended,confirmation:suspended?'RESUME':'SUSPEND'})});
    await afReload();
  }
  const afNotesMap=rows=>new Map(rows.map(n=>[n.target_type+':'+n.target_id,n]));
  function afNoteEditor(kind,id,existing){
    const item=existing||{},body=el('div');
    const note=afInput(body,tr('Internal admin note','ملاحظة الأدمن الداخلية'),item.note||'','textarea');
    note.maxLength=1000;note.rows=4;
    const label=el('label','checkbox-row'),archive=document.createElement('input');
    archive.type='checkbox';archive.checked=Boolean(item.archived_at);
    label.append(archive,el('span','',tr('Archive this row in admin only (no payment changes)','أرشفة السطر في الأدمن فقط دون تغيير الدفع')));
    body.append(label);
    const save=afBtn(tr('Save note / archive','حفظ الملاحظة / الأرشفة'),async()=>{
      await api('/api/admin/finance/notes/'+kind+'/'+id,{method:'PUT',body:JSON.stringify({note:note.value.trim(),archived:archive.checked})});
      modal.close();await afReload();
    },'button small');
    const erase=afBtn(tr('Delete note only','حذف الملاحظة فقط'),async()=>{
      if(!await afConfirm('Delete this admin note only? The financial record remains.','حذف الملاحظة الإدارية فقط؟ السجل المالي سيبقى.'))return;
      await api('/api/admin/finance/notes/'+kind+'/'+id,{method:'DELETE',body:JSON.stringify({confirmation:'DELETE NOTE'})});
      modal.close();await afReload();
    });
    openModal(tr('Admin note and archive','ملاحظات وأرشفة الأدمن'),body,[save,erase]);
  }
  async function afRenderBilling(){
    if(!['admin','owner'].includes(currentUser?.role))return;
    const panel=document.querySelector('[data-admin-panel="billing"]');
    if(!panel)return;
    const annotations=afNotesMap(await api('/api/admin/finance/notes',{cache:'no-store'}));
    const subs=document.getElementById('adminSubscriptionsBody');
    if(subs){
      const subscriptionDetails=await api('/api/admin/subscriptions',{cache:'no-store'});
      const subscriptionLookup=new Map(subscriptionDetails.map(item=>[String(item.id),item]));
      const head=subs.closest('table').querySelector('thead tr');
      if(head&&!head.querySelector('[data-af-actions]')){
        const th=el('th','',tr('Actions','الإجراءات'));th.dataset.afActions='yes';head.append(th);
      }
      for(const trRow of subs.querySelectorAll('tr')){
        const id=trRow.dataset.financeId;if(!id)continue;
        const note=annotations.get('subscription:'+id);
        trRow.hidden=Boolean(note?.archived_at)&&!afShowArchived;
        const actions=afActionBar(),cell=el('td');
        actions.append(afBtn(tr('Preview','معاينة'),()=>{
          const item=subscriptionLookup.get(id)||{};
          openModal(tr('Subscription details','تفاصيل الاشتراك'),kv([
            [tr('Customer','العميل'),item.owner||'—'],[tr('Email','البريد'),item.owner_email||'—'],
            [tr('Plan','الخطة'),item.plan||'—'],[tr('Status','الحالة'),financeStatusLabel(item.status)],
            [tr('Valid until','تاريخ الانتهاء'),item.current_period_end?fmtDate(item.current_period_end):'—'],
            [tr('Verified payments','دفعات مؤكدة'),item.verified_payment_count||0]
          ]));
        }));
        actions.append(afBtn(tr('View / note / archive','عرض / ملاحظة / أرشفة'),()=>afNoteEditor('subscription',id,note)));
        const suspended=trRow.dataset.financeSuspended==='true';
        const subscription=subscriptionLookup.get(id);
        if(subscription?.can_manage!==false){
          actions.append(afBtn(suspended?tr('Resume access','تنشيط الاشتراك'):tr('Suspend access','تعليق الاشتراك'),()=>afToggleSubscription(id,suspended)));
          if(subscription?.status!=='cancelled')actions.append(afBtn(tr('Cancel subscription','إلغاء الاشتراك'),()=>afCancelSubscription(id)));
        }
        if(subscription?.can_delete===true){
          actions.append(afBtn(tr('Delete empty record','حذف السجل الفارغ'),async()=>{
            if(!await afConfirm('Permanently remove this subscription ONLY if it has no active trial or any payment history?',
              'تأكيد حذف الاشتراك نهائيًا بشرط عدم وجود تجربة سارية أو أي سجل دفع؟'))return;
            await api('/api/admin/finance/subscriptions/'+id,{
              method:'DELETE',body:JSON.stringify({confirmation:'DELETE EMPTY SUBSCRIPTION'})});
            await afReload();
          }));
        }else{
          actions.append(afBtn(tr('Archive','أرشفة'),()=>afArchiveRecord('subscription',id,note)));
        }
        cell.append(actions);trRow.append(cell);
      }
      let toggle=panel.querySelector('#afBillingArchiveToggle');
      if(!toggle){
        toggle=afBtn('',async()=>{afShowArchived=!afShowArchived;await afReload();});
        toggle.id='afBillingArchiveToggle';
        subs.closest('.admin-section').querySelector('header')?.append(toggle);
      }
      toggle.textContent=afShowArchived?tr('Hide archived','إخفاء المؤرشف'):tr('Show archived','عرض المؤرشف');
    }
    const ordersBox=document.getElementById('adminTransactions');
    if(ordersBox){
      const details=await api('/api/billing/admin/orders',{cache:'no-store'});
      const lookup=new Map(details.map(item=>[String(item.id),item]));
      for(const row of ordersBox.querySelectorAll('tr[data-finance-id]')){
        const id=row.dataset.financeId,order=lookup.get(id),note=annotations.get('order:'+id);
        row.dataset.financeArchived=String(Boolean(note?.archived_at));
        row.hidden=Boolean(note?.archived_at)&&!afShowArchived;
        const actions=afActionBar();
        actions.append(afBtn(tr('Note / archive','ملاحظة / أرشفة'),()=>afNoteEditor('order',id,note)));
        if(order){
          actions.append(afBtn(tr('Preview','معاينة'),()=>{
            const summary=kv([
              [tr('Customer','العميل'),order.email||'—'],
              [tr('Status','الحالة'),order.status],
              [tr('Plan','الخطة'),order.plan_name],
              [tr('Method','الوسيلة'),order.method_label],
              [tr('Amount','المبلغ'),order.currency+' '+(order.amount_cents/100).toFixed(2)],
              [tr('Reference','المرجع'),order.payment_reference||'—'],
              [tr('Provider ID','معرف المزود'),order.provider_order_id||'—'],
              [tr('Sender','المرسل'),order.sender_name||'—']
            ]);
            for(const [name,value] of [
              [tr('Created','تاريخ الطلب'),order.created_at?fmtDate(order.created_at):null],
              [tr('Paid at','تاريخ الدفع'),order.paid_at?fmtDate(order.paid_at):null],
              [tr('Sender email','بريد المرسل'),order.sender_email],
              [tr('Sender bank','بنك المرسل'),order.sender_bank],
              [tr('Sender account','حساب المرسل'),order.sender_account],
              [tr('Payer','الدافع'),order.payer_name],
              [tr('Transfer date','تاريخ التحويل'),order.transfer_date],
              [tr('Amount sent','المبلغ المرسل'),order.amount_sent_cents?order.currency+' '+(order.amount_sent_cents/100).toFixed(2):null],
              [tr('Billing note','ملاحظة الدفع'),order.billing_note],
              [tr('Rejection reason','سبب الرفض'),order.reject_reason]
            ])if(value)summary.append(kv([[name,value]]));
            if(order.has_receipt){
              const link=el('a','button ghost small',tr('View receipt','عرض الإيصال'));
              link.href='/api/billing/orders/'+encodeURIComponent(id)+'/receipt';
              link.target='_blank';link.rel='noopener noreferrer';summary.append(link);
            }
            openModal(tr('Payment details','تفاصيل الدفع'),summary);
          }));
          if(order.status==='pending_review'&&!order.provider_environment&&!order.provider_order_id){
            actions.append(afBtn(tr('Verify and accept','تحقق ثم اعتماد'),async()=>{
              const ref=await window.requestInput(tr('Enter the payment reference you independently verified','أدخل مرجع الدفع الذي تحققت من استلامه'),order.payment_reference||'');
              if(ref===null)return;
              if(ref.trim().length<3||ref.trim().length>200)throw Error(tr('Reference must contain 3–200 characters','المرجع يجب أن يكون بين 3 و200 حرف'));
              if(!await afConfirm('I verified the funds were actually received. Activate the purchased period?',
                'أؤكد استلام المال فعليًا. هل تريد تفعيل الفترة المدفوعة؟'))return;
              await api('/api/billing/admin/orders/'+id+'/confirm',{method:'POST',body:JSON.stringify({reference:ref.trim()})});
              await afReload();
            },'button small'));
            actions.append(afBtn(tr('Reject','رفض'),async()=>{
              const why=await window.requestInput(tr('Reason for rejecting the receipt','سبب رفض الإيصال'),'');
              if(why===null)return;
              if(why.trim().length<3||why.trim().length>500)throw Error(tr('Enter a valid reason','أدخل سببًا صحيحًا'));
              if(!await afConfirm('Reject this unverified manual payment?','تأكيد رفض هذا الدفع اليدوي غير الموثق؟'))return;
              await api('/api/billing/admin/orders/'+id+'/reject',{method:'POST',body:JSON.stringify({reason:why.trim()})});
              await afReload();
            }));
          }else{
            const reason=order.provider_environment||order.provider_order_id
              ?tr('Provider payments require verification by the payment provider; manual approval is unavailable.','يتطلب هذا الدفع تحقق مزود الدفع؛ لا يمكن اعتماده يدويًا.')
              :tr('Accept or reject becomes available after the customer submits payment evidence for review.','يتاح القبول أو الرفض بعد إرسال العميل إثبات الدفع للمراجعة.');
            actions.append(afUnavailable(tr('Accept / reject','قبول / رفض'),reason));
          }
          if(['awaiting_payment','pending_review','failed','rejected'].includes(order.status)&&!order.paid_at&&!order.provider_capture_id){
            actions.append(afBtn(tr('Cancel','إلغاء'),async()=>{
              if(!await afConfirm('Cancel this unpaid order? Provider status is checked before cancellation. No refund is issued.',
                'تأكيد إلغاء طلب الدفع غير المسدد؟ يتم التحقق من حالة المزود أولًا؛ هذا الإجراء لا يُصدر استردادًا.'))return;
              await api('/api/billing/admin/orders/'+id+'/cancel',{method:'POST',body:JSON.stringify({confirmation:'CANCEL UNPAID ORDER'})});
              await afReload();
            }));
          }else{
            actions.append(afUnavailable(tr('Cancel','إلغاء'),tr('Only unpaid, uncaptured orders can be cancelled.','الإلغاء متاح فقط للطلبات غير المسددة التي لم يتم تحصيلها.')));
          }
          if(['failed','cancelled','rejected'].includes(order.status)&&!order.provider_order_id&&!order.provider_capture_id&&!order.payment_reference&&!order.has_receipt&&!order.paid_at){
            actions.append(afBtn(tr('Delete empty draft','حذف المسودة الفارغة'),async()=>{
              if(!await afConfirm('Permanently delete this unverified, unused order draft?','تأكيد نهائي لحذف مسودة طلب الدفع الفارغة؟'))return;
              await api('/api/admin/finance/orders/'+id,{method:'DELETE',body:JSON.stringify({confirmation:'DELETE EMPTY ORDER'})});
              await afReload();
            }));
          }else{
            actions.append(afBtn(tr('Archive','أرشفة'),()=>afArchiveRecord('order',id,note)));
          }
        }
        row.querySelector('[data-finance-actions]').replaceChildren(actions);
      }
      afOrderControls(ordersBox);
    }
    await afRenderPaidCustomers(panel,annotations);
  }

  async function afRenderPaidCustomers(panel,annotations){
    const subscribers=await api('/api/admin/subscriptions',{cache:'no-store'});
    const paid=subscribers.filter(row=>row.verified_payment_count>0);
    let host=panel.querySelector('#afPayingCustomers');
    if(!host){
      host=el('section','admin-section');host.id='afPayingCustomers';
      const transactions=document.getElementById('adminTransactions')?.closest('.admin-section');
      if(transactions)transactions.before(host);else panel.append(host);
    }
    const header=el('header'),heading=el('div');
    heading.append(el('small','',tr('VERIFIED PAYMENTS','المدفوعات المؤكدة')),
      el('h2','',tr('Paying subscribers','العملاء الذين سددوا الاشتراك')));
    header.append(heading);host.replaceChildren(header);
    const summary=el('p','lead',tr('Clients with at least one verified paid order, including expired subscriptions. Test and unverified payments are excluded.',
      'العملاء الذين لديهم عملية دفع مؤكدة واحدة على الأقل، بما في ذلك الاشتراكات المنتهية. لا تُحسب المدفوعات التجريبية أو غير المؤكدة.'));
    host.append(summary);
    const toolbar=afActionBar();
    const search=document.createElement('input');search.type='search';
    search.placeholder=tr('Search paying customers','بحث بين العملاء الذين دفعوا');
    search.setAttribute('aria-label',search.placeholder);
    const status=document.createElement('select');
    for(const [value,label] of [['all',tr('All paying','كل الدافعين')],['active',tr('Active only','نشط فقط')],['suspended',tr('Suspended','المعلق')],['expired',tr('Expired / other','منتهي / غير نشط')]])
      status.add(new Option(label,value));
    toolbar.append(search,status);host.append(toolbar);
    const table=el('table'),thead=el('thead'),head=el('tr');
    for(const label of [tr('Customer','العميل'),tr('Plan','الخطة'),
      tr('Subscription','الاشتراك'),tr('Verified paid','إجمالي المدفوع'),
      tr('Last payment','آخر دفع'),tr('Valid until','صالح حتى'),
      tr('Actions','إجراءات')])head.append(el('th','',label));
    thead.append(head);table.append(thead);
    const tbody=el('tbody');table.append(tbody);
    const wrap=el('div','table-wrap');wrap.append(table);host.append(wrap);
    const caption=el('p','lead');host.append(caption);
    const now=Date.now();
    function isPaidActive(p){
      return !p.admin_suspended_at&&p.status==='active'
        &&p.current_period_end && new Date(p.current_period_end).getTime()>now;
    }
    function draw(){
      tbody.replaceChildren();
      const q=search.value.trim().toLowerCase();
      const filtered=paid.filter(p=>{
        if(annotations.get('subscription:'+p.id)?.archived_at&&!afShowArchived)return false;
        const active=isPaidActive(p),suspended=Boolean(p.admin_suspended_at);
        if(status.value==='active'&&!active)return false;
        if(status.value==='suspended'&&!suspended)return false;
        if(status.value==='expired'&&(active||suspended))return false;
        return !q||[p.owner,p.owner_email,p.plan].some(v=>String(v||'').toLowerCase().includes(q));
      });
      for(const customer of filtered){
        const row=el('tr'),valid=isPaidActive(customer);
        const state=customer.admin_suspended_at?tr('Suspended','معلق')
          :valid?tr('Active','نشط'):tr('Expired / inactive','منتهي / غير نشط');
        const total=(customer.verified_totals||[]).map(
          t=>t.currency+' '+(t.amount_cents/100).toFixed(2)).join(' · ')||'—';
        for(const value of [
          (customer.owner||'—')+' · '+(customer.owner_email||'—'),
          customer.plan||'—',state,total,
          customer.last_paid_at?fmtDate(customer.last_paid_at):'—',
          customer.current_period_end?fmtDate(customer.current_period_end):'—'
        ])row.append(el('td','',value));
        const action=el('td'),buttons=afActionBar();
        buttons.append(afBtn(tr('View','عرض'),()=>{
          openModal(tr('Verified paying customer','عميل دفع بالفعل'),kv([
            [tr('Customer','العميل'),customer.owner||'—'],
            [tr('Email','البريد'),customer.owner_email||'—'],
            [tr('Plan','الخطة'),customer.plan||'—'],
            [tr('Subscription status','حالة الاشتراك'),state],
            [tr('Verified payments','دفعات مؤكدة'),customer.verified_payment_count],
            [tr('Total by currency','الإجمالي لكل عملة'),total],
            [tr('Last payment','آخر دفع'),customer.last_paid_at?fmtDate(customer.last_paid_at):'—'],
            [tr('Valid until','تاريخ الانتهاء'),customer.current_period_end?fmtDate(customer.current_period_end):'—']
          ]));
        }));
        buttons.append(afBtn(tr('Manage','إدارة'),()=>afNoteEditor('subscription',customer.id,
          annotations.get('subscription:'+customer.id))));
        if(customer.can_manage!==false)buttons.append(afBtn(customer.admin_suspended_at?tr('Resume','تنشيط'):tr('Suspend','تعليق'),
          ()=>afToggleSubscription(customer.id,Boolean(customer.admin_suspended_at))));
        if(customer.can_manage!==false&&customer.status!=='cancelled')buttons.append(afBtn(tr('Cancel subscription','إلغاء الاشتراك'),()=>afCancelSubscription(customer.id)));
        buttons.append(afBtn(tr('Archive','أرشفة'),()=>afArchiveRecord('subscription',customer.id,annotations.get('subscription:'+customer.id))));
        action.append(buttons);row.append(action);tbody.append(row);
      }
      caption.textContent=tr('Showing ','المعروض ')+filtered.length+' / '+paid.length+
        tr(' verified paying customers',' من العملاء الذين دفعوا بشكل موثق');
      if(!filtered.length){
        const trRow=el('tr'),td=el('td','',tr('No matching paying customers','لا يوجد عملاء مطابقون'));
        td.colSpan=7;trRow.append(td);tbody.append(trRow);
      }
    }
    search.oninput=draw;status.onchange=draw;draw();
  }


  function afOrderControls(host){
    host.querySelector('[data-finance-toolbar]')?.remove();
    host.querySelector('[data-finance-pager]')?.remove();
    const rows=[...host.querySelectorAll('tr[data-finance-id]')],tbody=host.querySelector('tbody');
    if(!tbody)return;
    const tools=el('div','finance-toolbar');tools.dataset.financeToolbar='';
    const search=document.createElement('input');search.type='search';search.value=afOrderView.query;
    search.placeholder=tr('Search customer, order or payment reference','ابحث بالعميل أو الطلب أو مرجع الدفع');search.setAttribute('aria-label',search.placeholder);
    const state=document.createElement('select');state.setAttribute('aria-label',tr('Payment status','حالة الدفع'));
    for(const value of ['all','awaiting_payment','pending_review','paid','sandbox_paid','cancelled','failed','rejected'])state.add(new Option(value==='all'?tr('All statuses','كل الحالات'):financeStatusLabel(value),value));
    state.value=afOrderView.status;
    const size=document.createElement('select');size.setAttribute('aria-label',tr('Rows per page','عدد الصفوف في الصفحة'));
    for(const value of [10,25,50])size.add(new Option(value+tr(' rows',' صفوف'),String(value)));size.value=String(afOrderView.size);
    tools.append(search,state,size);host.prepend(tools);
    const pager=el('div','finance-pagination');pager.dataset.financePager='';
    const count=el('span');count.setAttribute('role','status');count.setAttribute('aria-live','polite');
    const prev=el('button','button ghost small',tr('Previous','السابق'));
    const next=el('button','button ghost small',tr('Next','التالي'));
    prev.type=next.type='button';prev.onclick=()=>{afOrderView.page--;draw();};next.onclick=()=>{afOrderView.page++;draw();};
    pager.append(count,prev,next);host.append(pager);
    const empty=el('tr'),cell=el('td','finance-empty');cell.colSpan=8;empty.append(cell);tbody.append(empty);
    function draw(){
      const filtered=rows.filter(row=>(!annotationsFor(row))&&(afOrderView.status==='all'||row.dataset.financeStatus===afOrderView.status)&&row.dataset.financeSearch.includes(afOrderView.query.trim().toLowerCase()));
      const pages=Math.max(1,Math.ceil(filtered.length/afOrderView.size));afOrderView.page=Math.max(1,Math.min(pages,afOrderView.page));
      const start=(afOrderView.page-1)*afOrderView.size,visible=new Set(filtered.slice(start,start+afOrderView.size));
      for(const row of rows)row.hidden=!visible.has(row);
      empty.hidden=filtered.length>0;cell.textContent=rows.length?tr('No matching payments','لا توجد مدفوعات مطابقة'):tr('No payment orders yet','لا توجد طلبات دفع بعد');
      count.textContent=(filtered.length?start+1:0)+'–'+Math.min(start+afOrderView.size,filtered.length)+' / '+filtered.length+tr(' payments',' عملية')+' · '+afOrderView.page+' / '+pages;
      prev.disabled=afOrderView.page===1;next.disabled=afOrderView.page===pages;
    }
    function annotationsFor(row){return row.dataset.financeArchived==='true'&&!afShowArchived;}
    search.oninput=()=>{afOrderView.query=search.value;afOrderView.page=1;draw();};
    state.onchange=()=>{afOrderView.status=state.value;afOrderView.page=1;draw();};
    size.onchange=()=>{afOrderView.size=Number(size.value);afOrderView.page=1;draw();};draw();
  }
  function afMethodPayload(method,enabled){
    const d=method.details||{};
    return {
      kind:method.kind,label:method.label,
      account_name:d.account_name||'',account_reference:d.account_reference||'',
      bank_name:d.bank_name||'',iban:d.iban||'',branch:d.branch||'',
      network:d.network||'',currency:d.currency||'USD',
      instructions:d.instructions||'',checkout_mode:d.checkout_mode||'manual',
      payment_url:d.payment_url||'',plan_id:d.plan_id||null,
      available_country_codes:d.available_country_codes||[],
      enabled:enabled===undefined?Boolean(method.enabled):enabled
    };
  }

  // Keep every saved payment method in the ONE existing provider catalogue.
  // The controls below use pre-existing platform method endpoints.
  window.adminFinanceLegacyUI={
    add(refresh){afMethodEditor(null,refresh);},
    edit(method,refresh){afMethodEditor(method,refresh);},
    preview(method){
      const d=method.details||{},masked=value=>{
        const txt=String(value||'');return txt?'••••'+txt.slice(-4):'—';
      };
      openModal(tr('Payment method preview','معاينة وسيلة الدفع'),kv([
        [tr('Method','الطريقة'),method.label],
        [tr('Type','النوع'),method.kind],
        [tr('Status','الحالة'),method.enabled?tr('Enabled','مفعلة'):tr('Disabled','معطلة')],
        [tr('Bank','البنك'),d.bank_name||'—'],
        [tr('Account holder','صاحب الحساب'),d.account_name||'—'],
        [tr('Reference, masked','المرجع مخفي'),masked(d.account_reference)],
        [tr('IBAN, masked','الآيبان مخفي'),masked(d.iban)],
        [tr('Currency','العملة'),d.currency||'USD'],
        [tr('Instructions','التعليمات'),d.instructions||'—'],
        [tr('Historical orders','طلبات سابقة'),method.historical_orders||0]
      ]));
    },
    async toggle(method,refresh){
      if(!await afConfirm(method.enabled?'Hide this payment method from new customers?':'Enable this payment method for customers?',
        method.enabled?'إخفاء وسيلة الدفع عن العملاء الجدد؟':'تفعيل وسيلة الدفع للعملاء؟'))return;
      await api('/api/billing/methods/'+method.id+'?platform=true',{
        method:'PUT',body:JSON.stringify(afMethodPayload(method,!method.enabled))});
      await refresh();
    },
    async remove(method,refresh){
      if(!await afConfirm('Delete payment method '+method.label+'? It will no longer accept new orders. Existing payment transactions and their recorded method names remain.',
        'تأكيد حذف وسيلة الدفع '+method.label+'؟ لن تقبل طلبات جديدة. تبقى المعاملات السابقة وأسماء وسائلها المسجلة محفوظة.'))return;
      await api('/api/billing/methods/'+method.id+'?platform=true',{method:'DELETE'});
      await refresh();
    }
  };
  function afMethodEditor(method,reload){
    const existing=method?afMethodPayload(method):afMethodPayload({kind:'bank',label:'',enabled:false,details:{}});
    const body=el('div');
    const name=afInput(body,tr('Payment method name','اسم وسيلة الدفع'),existing.label);
    const kind=document.createElement('select');
    for(const option of ['bank','wallet','paypal','googlepay','binance','other'])kind.add(new Option(option,option));
    kind.value=existing.kind;
    body.append(labeled(tr('Type','النوع'),kind));
    const mode=document.createElement('select');
    for(const option of ['manual','link','paypal'])mode.add(new Option(option,option));
    mode.value=existing.checkout_mode;
    body.append(labeled(tr('Checkout mode','نمط الدفع'),mode));
    const fields={};
    for(const [key,en,ar] of [
      ['account_name','Account holder','صاحب الحساب'],
      ['account_reference','Account / receiving reference','رقم الحساب / الاستلام'],
      ['bank_name','Bank name','اسم البنك'],
      ['iban','IBAN','الآيبان'],['branch','Branch','الفرع'],
      ['currency','Currency','العملة'],['network','Network','الشبكة'],
      ['instructions','Customer payment instructions','تعليمات الدفع للعميل'],
      ['payment_url','HTTPS checkout URL','رابط الدفع HTTPS'],
      ['plan_id','Plan ID for hosted link','رقم الخطة للرابط'],
      ['available_country_codes','Country codes CSV','الدول المسموحة مفصولة بفواصل']
    ]){
      const raw=key==='available_country_codes'?(existing[key]||[]).join(','):existing[key]||'';
      fields[key]=afInput(body,tr(en,ar),raw,key==='instructions'?'textarea':'text');
    }
    name.maxLength=100;fields.instructions.maxLength=1000;
    const chk=document.createElement('input');chk.type='checkbox';chk.checked=Boolean(existing.enabled);
    const label=el('label','checkbox-row');label.append(chk,el('span','',tr('Enabled for new customer checkout','تفعيل للعملاء الجدد')));body.append(label);
    const save=afBtn(tr('Save payment method','حفظ طريقة الدفع'),async()=>{
      if(!name.value.trim())throw Error(tr('Method name is required','اسم الوسيلة مطلوب'));
      const get=key=>fields[key].value.trim();
      const payload={kind:kind.value,label:name.value.trim(),checkout_mode:mode.value,
        account_name:get('account_name'),account_reference:get('account_reference'),
        bank_name:get('bank_name'),iban:get('iban'),branch:get('branch'),
        currency:get('currency').toUpperCase()||'USD',
        network:get('network'),instructions:get('instructions'),payment_url:get('payment_url'),
        plan_id:get('plan_id')?Number(get('plan_id')):null,
        available_country_codes:get('available_country_codes').split(',').map(x=>x.trim().toUpperCase()).filter(Boolean),
        enabled:chk.checked};
      await api('/api/billing/methods'+(method?'/'+method.id:'')+'?platform=true',{
        method:method?'PUT':'POST',body:JSON.stringify(payload)});
      modal.close();await reload();
    },'button small');
    openModal(method?tr('Edit method','تعديل الوسيلة'):tr('Add bank / wallet','إضافة بنك / محفظة'),body,[save]);
  }

  const adminBillingLoader=ADMIN_LOADERS.billing;
  ADMIN_LOADERS.billing=async function(){
    await adminBillingLoader();
    await Promise.all([afRenderBilling(),window.loadAdminPaymentCatalogue?.()]);
  };

  // Existing Reports tab: CRUD applies to saved report filters only.
  // Verified transaction/revenue entries remain authoritative and read-only.
  let afShowArchivedReports=false;
  const afCsv=(value)=>{
    let v=String(value===null||value===undefined?'':value);
    if(/^\s*[=+@-]/.test(v))v="'"+v;
    return '"'+v.replace(/"/g,'""')+'"';
  };
  async function afReportPreview(report){
    const data=await api('/api/admin/finance/reports/'+encodeURIComponent(report.id)+'/results',{cache:'no-store'});
    const body=el('div');
    body.append(el('p','',tr('Verified revenue: ','إيرادات مؤكدة: ')+(data.verified_revenue||[])
      .map(item=>item.currency+' '+(item.amount_cents/100).toFixed(2)).join(' · ')));
    if(data.truncated)body.append(el('p','api-message',
      tr('Showing first 500 payments. Narrow date filters for a complete export.',
         'يظهر أول 500 طلب دفع. ضيّق الفترة للحصول على تصدير كامل.')));
    const wrap=el('div','table-wrap'),table=el('table'),head=el('thead'),header=el('tr');
    for(const label of [tr('Customer','العميل'),tr('Plan','الخطة'),tr('Method','الوسيلة'),tr('Amount','المبلغ'),tr('Status','الحالة'),tr('Date','التاريخ')])header.append(el('th','',label));
    head.append(header);table.append(head);
    const tbody=el('tbody');
    for(const record of (data.items||[]).slice(0,100)){
      const row=el('tr');
      for(const value of [record.email,record.plan_name,record.method_label,
        record.currency+' '+(record.amount_cents/100).toFixed(2),
        record.status,record.created_at||'—'])row.append(el('td','',value));
      tbody.append(row);
    }
    table.append(tbody);wrap.append(table);body.append(wrap);
    const exportBtn=afBtn(tr('Export CSV','تصدير CSV'),()=>{
      const headings=['Email','Plan','Method','Amount cents','Currency','Status','Created','Paid'];
      const dataRows=(data.items||[]).map(i=>[i.email,i.plan_name,i.method_label,
        i.amount_cents,i.currency,i.status,i.created_at,i.paid_at]);
      const csv=[headings,...dataRows].map(row=>row.map(afCsv).join(',')).join('\r\n');
      const blob=new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'});
      const url=URL.createObjectURL(blob),a=el('a');
      a.href=url;a.download='pi-gateway-finance.csv';document.body.append(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    },'button small');
    openModal(report.name,body,[exportBtn]);
  }
  function afReportEditor(report,refresh){
    const root=el('div');
    const title=afInput(root,tr('Report name','اسم التقرير'),report?.name||'');title.maxLength=120;title.required=true;
    const status=document.createElement('select');
    for(const value of ['all','awaiting_payment','pending_review','paid','sandbox_paid','cancelled','failed','rejected'])
      status.add(new Option(value,value));
    status.value=report?.status||'all';root.append(labeled(tr('Payment status','حالة الدفع'),status));
    const search=afInput(root,tr('Customer / plan / method','العميل / الخطة / الوسيلة'),report?.search||'');search.maxLength=120;
    const from=afInput(root,tr('From date','من تاريخ'),report?.from_date||'','date');
    const to=afInput(root,tr('To date','إلى تاريخ'),report?.to_date||'','date');
    const save=afBtn(tr('Save report','حفظ التقرير'),async()=>{
      if(!title.reportValidity())return;
      await api('/api/admin/finance/reports'+(report?'/'+report.id:''),{
        method:report?'PUT':'POST',body:JSON.stringify({name:title.value.trim(),
          status:status.value,search:search.value.trim(),from_date:from.value||null,
          to_date:to.value||null})});
      modal.close();await refresh();
    },'button small');
    openModal(report?tr('Edit report','تعديل التقرير'):tr('New report','تقرير جديد'),root,[save]);
  }
  async function afRenderReports(){
    if(!['admin','owner'].includes(currentUser?.role))return;
    const panel=document.querySelector('[data-admin-panel="reports"]');
    if(!panel)return;
    let container=panel.querySelector('#afSavedReports');
    if(!container){container=el('details','admin-section');container.id='afSavedReports';panel.append(container);}
    container.replaceChildren(el('summary','',tr('Saved financial report filters','فلاتر التقارير المالية المحفوظة')));
    container.append(el('p','lead',tr(
      'Manage saved report filters, preview and export. Verified transactions and revenue cannot be rewritten.',
      'إدارة فلاتر التقارير ومعاينتها وتصديرها. لا يمكن تغيير العمليات والإيرادات المؤكدة.')));
    const tools=afActionBar();
    tools.append(afBtn(tr('+ New report','+ تقرير جديد'),()=>afReportEditor(null,afRenderReports),'button small'));
    tools.append(afBtn(afShowArchivedReports?tr('Hide archived','إخفاء المؤرشف'):tr('Show archived','عرض المؤرشف'),
      async()=>{afShowArchivedReports=!afShowArchivedReports;await afRenderReports();}));
    container.append(tools);
    const reports=await api('/api/admin/finance/reports',{cache:'no-store'});
    const shown=reports.filter(item=>afShowArchivedReports||!item.archived_at);
    if(!shown.length)container.append(el('p','',tr('No saved reports','لا توجد تقارير محفوظة')));
    for(const report of shown){
      const row=el('article','manage-row'),info=el('div');
      info.append(el('strong','',report.name),el('p','',
        report.status+' · '+(report.from_date||'—')+' — '+(report.to_date||'—')));
      const actions=afActionBar();
      actions.append(afBtn(tr('Preview / export','معاينة / تصدير'),()=>afReportPreview(report)));
      actions.append(afBtn(tr('Edit','تعديل'),()=>afReportEditor(report,afRenderReports)));
      actions.append(afBtn(report.archived_at?tr('Restore','استعادة'):tr('Archive','أرشفة'),async()=>{
        const archived=!report.archived_at;
        if(!await afConfirm(archived?'Archive this saved report filter?':'Restore this report?',
          archived?'تأكيد أرشفة إعداد التقرير؟':'تأكيد استعادة التقرير؟'))return;
        await api('/api/admin/finance/reports/'+report.id+'/archive',{method:'POST',
          body:JSON.stringify({suspended:archived,confirmation:archived?'ARCHIVE':'RESTORE'})});
        await afRenderReports();
      }));
      if(report.archived_at)actions.append(afBtn(tr('Delete filter','حذف إعداد التقرير'),async()=>{
        if(!await afConfirm('Delete only this saved report filter? Payment history will remain.',
          'تأكيد حذف إعداد التقرير فقط؟ ستبقى جميع المدفوعات محفوظة.'))return;
        await api('/api/admin/finance/reports/'+report.id,{method:'DELETE',
          body:JSON.stringify({confirmation:'DELETE REPORT'})});
        await afRenderReports();
      }));
      row.append(info,actions);container.append(row);
    }
  }
  const afPreviousReports=ADMIN_LOADERS.reports;
  const previousOverviewWithIntegrations=ADMIN_LOADERS.overview;
  window.addEventListener('authentication-cleared',()=>{
    document.querySelector('[data-visitor-counts]')?.remove();
  });
  async function loadVisitorCounts(){
    const panel=document.querySelector('#adminPage [data-admin-panel="overview"]');
    panel?.querySelector('[data-visitor-counts]')?.remove();
    if(!panel||!['admin','owner'].includes(currentUser?.role))return;
    const box=el('section','admin-section');
    box.dataset.visitorCounts='overview';
    panel.querySelector('.page-head').after(box);
    const header=el('header');
    const title=el('h2','',tr('Visitor analytics','إحصاءات الزيارات'));
    title.id='visitorCountsTitle';
    header.append(title,afBtn(tr('Refresh','تحديث'),loadVisitorCounts,'button small'));
    box.append(header);
    const status=el('p','',tr('Loading…','جارٍ التحميل…'));
    status.setAttribute('role','status');box.append(status);
    try{
      const data=await api('/api/admin/traffic/summary',{cache:'no-store'});
      const countFormat=new Intl.NumberFormat(lang);
      const dateFormat=new Intl.DateTimeFormat(lang,{
        timeZone:'UTC',calendar:'gregory',year:'numeric',month:'short',day:'numeric'
      });
      const formatDate=day=>dateFormat.format(new Date(day+'T00:00:00Z'));
      const labels=[
        tr('Period','الفترة'),
        tr('Page views','مشاهدات الصفحات'),
        tr('Approximate regions','المناطق التقريبية')
      ];
      const periods={
        today:tr('Today','اليوم'),month:tr('This month','هذا الشهر'),year:tr('This year','هذه السنة')
      };
      const regions={
        middle_east:tr('Middle East','الشرق الأوسط'),africa:tr('Africa','أفريقيا'),
        europe:tr('Europe','أوروبا'),americas:tr('Americas','الأمريكيتان'),
        asia:tr('Rest of Asia','بقية آسيا'),oceania:tr('Oceania','أوقيانوسيا'),
        other:tr('Other regions','مناطق أخرى'),
        unknown:tr('Location unavailable','الموقع غير متاح')
      };
      const listFormat=new Intl.ListFormat(lang,{type:'unit'});
      const wrapper=el('div','table-wrap admin-responsive-table');
      const table=el('table');
      table.setAttribute('aria-labelledby',title.id);
      const heading=el('tr');
      for(const label of labels){
        const cell=el('th','',label);cell.scope='col';heading.append(cell);
      }
      const head=el('thead'),body=el('tbody');
      head.append(heading);table.append(head,body);wrapper.append(table);
      for(const [key,label] of Object.entries(periods)){
        const total=data[key];
        const row=el('tr');row.dataset.trafficPeriod=key;
        const dateLabel=formatDate(total.end);
        const periodLabel=total.start===total.end?dateLabel:formatDate(total.start)+' – '+dateLabel;
        const period=el('div','',label);
        period.append(el('br'),el('small','',periodLabel));
        if(total.observed_since&&total.days_observed<total.days_in_period){
          const coverage=countFormat.format(total.days_observed)+' / '+countFormat.format(total.days_in_period);
          period.append(el('br'),el('small','',tr('Days with data','الأيام التي تتوفر عنها بيانات')+' '+coverage));
        }
        const views=el('strong','',total.views===null
          ?tr('No data','لا توجد بيانات')
          :countFormat.format(total.views));
        const breakdown=Object.entries(total.regions)
          .sort(([first,a],[second,b])=>Number(first==='unknown')-Number(second==='unknown')||b-a)
          .map(([region,count])=>(regions[region]||regions.unknown)+' '+countFormat.format(count));
        const locations=el('span','',breakdown.length?listFormat.format(breakdown):'—');
        [period,views,locations].forEach((value,index)=>{
          const cell=el('td');cell.dataset.label=labels[index];cell.append(value);row.append(cell);
        });
        body.append(row);
      }
      status.textContent=tr('Aden time · Includes visits without signing in','بتوقيت عدن · تشمل المشاهدات دون تسجيل الدخول');
      box.append(wrapper);
    }catch{
      status.textContent=tr('Visitor analytics are unavailable.','إحصاءات الزيارات غير متاحة.');
    }
  }
  ADMIN_LOADERS.overview=async function(){
    await Promise.all([previousOverviewWithIntegrations(),loadVisitorCounts()]);
  };
  ADMIN_LOADERS.reports=async function(){
    await Promise.all([afPreviousReports(), afRenderReports().catch(() => {
      document.getElementById('afSavedReports')?.append(textElement('p', tr('Could not load saved filters.', 'تعذّر تحميل الفلاتر المحفوظة.')));
    })]);
  };

  const nativePolicyLoader=ADMIN_LOADERS.policy;
  ADMIN_LOADERS.policy=async function(){
    await nativePolicyLoader();
    // Same provider form, accordion and model switches used by clients.
    // Admin-only actions are supplied by role-aware server routes, not a
    // second provider UI or a Pi session dependency.
    await window.renderManagement(
      managementHost(document.querySelector('[data-admin-panel="policy"]'),'adminNativeCatalogMaintenance'),
      'providers',true);
  };
  copy.en.adminLibraries='Libraries';copy.ar.adminLibraries='إدارة المكتبات';
  ADMIN_LOADERS.libraries=function(){return window.renderManagement(document.querySelector('[data-admin-panel="libraries"]'),'libraries',true)};
  ADMIN_LOADERS.audit=function(){return window.renderManagement(document.querySelector('[data-admin-panel="audit"]'),'logs',true)};
  ADMIN_LOADERS.github=loadAdminGithubAdmin;
  ADMIN_LOADERS.settings=function(){return window.renderManagement(document.querySelector('[data-admin-panel="settings"]'),'locations',true)};
  ADMIN_LOADERS.security=function(){return window.renderManagement(document.querySelector('[data-admin-panel="security"]'),'security')};
  const adminAccountLoader=ADMIN_LOADERS.account;
  ADMIN_LOADERS.account=async function(){await adminAccountLoader();await window.renderManagement(managementHost(document.querySelector('[data-admin-panel="account"]'),'adminAccountActivity'),'logs');};
  window.openClientView=async function(name){clientView=name;await page('clientPage');};
  window.openAdminView=async function(name){if(['admin','owner'].includes(currentUser?.role))adminView=name;await page('adminPage');};

  /* ===== Homepage Content: Landing carousel + Admin "Homepage Content" ===== */
    Object.assign(copy.en,{adminHomepage:'Homepage Content',adminHomepageLead:'Manage the Landing carousel: offers, announcements, partner promotions and platform messages.'});
    Object.assign(copy.ar,{adminHomepage:'محتوى الصفحة الرئيسية',adminHomepageLead:'أدر شريط الصفحة الرئيسية: العروض والإعلانات وترويج الشركاء ورسائل المنصة.'});
  
    var HOME_TYPE_LABEL = { platform:['Platform Information','معلومات المنصة'], announcement:['Announcement','إعلان'], offer:['Offer','عرض'], update:['Update / News','تحديث / خبر'], partner:['Partner Promotion','ترويج شريك'], advertisement:['Advertisement','إعلان مدفوع'] };
    var HOME_BADGE_LABEL = { new:['New','جديد'], offer:['Offer','عرض'], important:['Important','مهم'], update:['Update','تحديث'] };
    var HOME_ICONS = ['icon-opencode','icon-github','icon-grid','icon-file','icon-folder','icon-clock','icon-diff','icon-home','icon-chat','icon-commit','icon-shield','icon-settings','icon-search','icon-link','icon-user','icon-terminal'];
    var home = { host:null, track:null, viewport:null, dots:null, prev:null, next:null, play:null, items:[], index:0, timer:null, autoEnabled:true, hovered:false, focused:false, built:false, editing:null };
    var homeReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  
    function homeLabel(map, key) { var row = map[key]; return row ? (lang === 'ar' ? row[1] : row[0]) : ''; }
    function homeSvg(id) { return '<svg class="ui-icon" aria-hidden="true"><use href="#' + id + '"/></svg>'; }
    function homeControlSvg(kind) { return '<svg class="ui-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">' + (kind === 'pause' ? '<path d="M9 5v14M15 5v14"/>' : '<path d="m9 5 9 7-9 7Z"/>') + '</svg>'; }
    function homeLocalized(target, value) {
      target.replaceChildren();
      String(value || '').split(/(OpenCode|GitHub|50 MB)/g).forEach(function (part) {
        if (!part) return;
        if (/^(OpenCode|GitHub|50 MB)$/.test(part)) { var b = document.createElement('bdi'); b.dir = 'ltr'; b.textContent = part; target.append(b); }
        else target.append(document.createTextNode(part));
      });
    }
    function homeVisible() { var v = home.host ? parseInt(getComputedStyle(home.host).getPropertyValue('--cards'), 10) : 3; return v > 0 ? v : 3; }
    function homeMax() { return Math.max(0, home.items.length - homeVisible()); }
    function homeRtl() { return (document.documentElement.dir || 'ltr') === 'rtl'; }
  
    function homeBuildShell() {
      var host = home.host; host.replaceChildren(); home.built = true;
      var viewport = el('div', 'home-viewport'); var track = el('div', 'home-track'); viewport.append(track);
      var nav = el('div', 'home-nav');
      var prev = el('button', 'home-arrow home-prev'); prev.type = 'button'; prev.innerHTML = homeSvg('icon-back');
      var dots = el('div', 'home-dots');
      var next = el('button', 'home-arrow home-next'); next.type = 'button'; next.innerHTML = homeSvg('icon-back');
      var play = el('button', 'home-arrow home-play'); play.type = 'button';
      nav.append(prev, dots, next, play); host.append(viewport, nav);
      home.viewport = viewport; home.track = track; home.dots = dots; home.prev = prev; home.next = next; home.play = play;
      prev.addEventListener('click', function (e) { homeGo(home.index - 1); if (e.detail > 0) prev.blur(); });
      next.addEventListener('click', function (e) { homeGo(home.index + 1); if (e.detail > 0) next.blur(); });
      play.addEventListener('click', function (e) { home.autoEnabled = !home.autoEnabled; homeUpdate(); homeSchedule(); if (e.detail > 0) play.blur(); });
      host.addEventListener('pointerenter', function (e) { if (e.pointerType === 'mouse') { home.hovered = true; homeSchedule(); } });
      host.addEventListener('pointerleave', function () { home.hovered = false; homeSchedule(); });
      host.addEventListener('focusin', function () { home.focused = true; homeSchedule(); });
      host.addEventListener('focusout', function () { home.focused = false; homeSchedule(); });
      host.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); homeGo(home.index + (((e.key === 'ArrowRight') !== homeRtl()) ? 1 : -1)); }
        else if (e.key === 'Home') { e.preventDefault(); homeGo(0); }
        else if (e.key === 'End') { e.preventDefault(); homeGo(homeMax()); }
      });
      var start = null;
      viewport.addEventListener('pointerdown', function (e) { if (e.pointerType !== 'mouse') start = { x: e.clientX, y: e.clientY }; });
      viewport.addEventListener('pointerup', function (e) {
        if (!start) return; var dx = e.clientX - start.x, dy = e.clientY - start.y; start = null;
        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.3) homeGo(home.index + (((dx < 0) !== homeRtl()) ? 1 : -1));
      });
      document.addEventListener('visibilitychange', homeSchedule);
      if (homeReduced.addEventListener) homeReduced.addEventListener('change', function () { home.autoEnabled = !homeReduced.matches; homeUpdate(); homeSchedule(); });
      if (window.ResizeObserver) new ResizeObserver(function () { homeUpdate(); }).observe(viewport);
    }
  
    function homeRenderCards() {
      if (!home.track) return;
      var ar = lang === 'ar'; home.track.replaceChildren();
      home.items.forEach(function (item) {
        var card = el('article', 'home-card');
        card.setAttribute('data-type', item.item_type || '');
        card.setAttribute('data-media', item.media_kind || 'none');
        if (item.media_kind !== 'none') {
          var media = el('div', 'home-media');
          if (item.media_kind === 'image' && item.image_url) {
            var img = document.createElement('img'); img.src = item.image_url; img.alt = '';
            img.onerror = function () { media.innerHTML = homeSvg(item.icon || 'icon-grid'); };
            media.append(img);
          }
          else media.innerHTML = homeSvg(item.icon || 'icon-grid');
          card.append(media);
        }
        if (item.badge && HOME_BADGE_LABEL[item.badge]) { var badge = el('span', 'home-badge', homeLabel(HOME_BADGE_LABEL, item.badge)); badge.setAttribute('data-badge', item.badge); card.append(badge); }
        var title = el('h3', 'home-title'); homeLocalized(title, ar ? item.title_ar : item.title_en); card.append(title);
        var body = el('p', 'home-text'); homeLocalized(body, ar ? item.body_ar : item.body_en); card.append(body);
        var ctaLabel = ar ? item.cta_label_ar : item.cta_label_en;
        if (ctaLabel && item.cta_url) { var link = el('a', 'home-cta'); link.href = item.cta_url; homeLocalized(link, ctaLabel); card.append(link); }
        home.track.append(card);
      });
    }
  
    function homeRenderDots() {
      if (!home.dots) return;
      var total = homeMax() + 1;
      if (home.dots.children.length !== total) {
        home.dots.replaceChildren();
        for (var i = 0; i < total; i++) (function (n) {
          var dot = el('button', 'home-dot'); dot.type = 'button';
          dot.addEventListener('click', function (e) { homeGo(n); if (e.detail > 0) dot.blur(); });
          home.dots.append(dot);
        })(i);
      }
    }
  
    function homeUpdate() {
      if (!home.track || !home.items.length) return;
      if (home.index > homeMax()) home.index = 0;
      homeRenderDots();
      var cards = home.track.children;
      var gap = parseFloat(getComputedStyle(home.track).gap || '0') || 20;
      var cw = cards[0] ? cards[0].getBoundingClientRect().width : 0;
      var offset = home.index * (cw + gap);
      home.track.style.transform = homeRtl() ? ('translateX(' + offset + 'px)') : ('translateX(-' + offset + 'px)');
      var vis = homeVisible();
      for (var i = 0; i < cards.length; i++) { var shown = i >= home.index && i < home.index + vis; cards[i].setAttribute('aria-hidden', String(!shown)); cards[i].inert = !shown; }
      var dots = home.dots.children;
      for (var j = 0; j < dots.length; j++) dots[j].setAttribute('aria-current', String(j === home.index));
      if (home.play) { home.play.innerHTML = homeControlSvg(home.autoEnabled ? 'pause' : 'play'); home.play.setAttribute('aria-label', home.autoEnabled ? tr('Pause automatic rotation', 'إيقاف الدوران التلقائي') : tr('Resume automatic rotation', 'استئناف الدوران التلقائي')); }
    }
  
    function homeSchedule() {
      if (home.timer) { clearTimeout(home.timer); home.timer = null; }
      var playing = home.autoEnabled && !home.hovered && !home.focused && !document.hidden && !homeReduced.matches;
      if (home.host) home.host.setAttribute('data-playing', playing ? 'true' : 'false');
      if (playing) home.timer = setTimeout(function () { homeGo(home.index + 1); }, 6500);
    }
  
    function homeGo(next) { var max = homeMax(); home.index = next > max ? 0 : (next < 0 ? max : next); homeUpdate(); homeSchedule(); }
  
    function homeWithPlatformBenefits(items) {
      // Owner-approved product information, not demo projects or database rows.
      // Preserve every admin item, its dates/media/CTA and existing order.
      var existing=Array.isArray(items)?items:[],icons=['icon-terminal','icon-github','icon-link','icon-clock'];
      var required=icons.map(function(icon,index){
        var key='b'+(index+1);
        return {id:'gateway-benefit-'+(index+1),item_type:'platform',media_kind:'icon',icon:icon,
          title_en:copy.en[key+'t'],title_ar:copy.ar[key+'t'],body_en:copy.en[key+'d'],body_ar:copy.ar[key+'d']};
      });
      return required.filter(function(info){return !existing.some(function(item){return item.title_en===info.title_en&&item.title_ar===info.title_ar&&item.body_en===info.body_en&&item.body_ar===info.body_ar;});}).concat(existing);
    }

    async function renderHomeCarousel() {
      var host = document.getElementById('homeCarousel');
      if (!host) return;
      home.host = host;
      var items;
      try { items = await api('/api/homepage', { cache: 'no-store', allowAnonymous: true }); }
      catch (error) { items=home.remoteItems||[]; }
      home.remoteItems=Array.isArray(items)?items:[];
      home.items = homeWithPlatformBenefits(home.remoteItems);
      if (!home.items.length) { host.replaceChildren(); return; }
      if (!home.built || !home.track) homeBuildShell();
      homeRenderCards(); homeUpdate(); homeSchedule();
    }
    window.renderHomeCarousel = renderHomeCarousel;
  
    function homeField(id, labelText, tag, attrs) { var wrap = el('label'); wrap.append(el('span', '', labelText)); var input = document.createElement(tag); input.id = id; if (attrs) for (var k in attrs) input.setAttribute(k, attrs[k]); wrap.append(input); return wrap; }
    function homeOptions(select, pairs) { select.replaceChildren(); pairs.forEach(function (pair) { var o = document.createElement('option'); o.value = pair[0]; o.textContent = pair[1]; select.append(o); }); }
  
    function adminHomepageRow(item, position, rows, headings) {
      const row=document.createElement('tr');
      const title=el('td');title.append(el('strong','',lang==='ar'?item.title_ar:item.title_en));
      const subtitle=el('small','homepage-admin-alt-title',lang==='ar'?item.title_en:item.title_ar);subtitle.dir='auto';title.append(subtitle);
      const type=el('td','',homeLabel(HOME_TYPE_LABEL,item.item_type));
      const dates=el('td','',(item.starts_at?String(item.starts_at).slice(0,10):'—')+' / '+(item.ends_at?String(item.ends_at).slice(0,10):'—'));
      const status=el('td');
      const now=Date.now();
      const state=item.archived_at?tr('Archived','مؤرشف'):!item.enabled?tr('Disabled','معطّل'):item.starts_at&&Date.parse(item.starts_at)>now?tr('Scheduled','مجدول'):
        item.ends_at&&Date.parse(item.ends_at)<now?tr('Ended','انتهى'):tr('Published','منشور');
      status.append(el('strong','',state));
      if(item.pinned)status.append(el('small','homepage-admin-alt-title',tr('Pinned','مثبّت')));
      const actions=el('td');const controls=el('div','homepage-admin-row-actions');actions.append(controls);
      const action=(icon,label,run,disabled=false)=>{
        const button=window.adminRecordAction(icon,label,async()=>{
          button.disabled=true;
          try{await run();}catch(error){apiMessage('adminHomepageMessage',error.message,true);}
          finally{button.disabled=false;}
        },disabled);
        controls.append(button);return button;
      };
      action('icon-eye',tr('Review homepage item','مراجعة عنصر الصفحة الرئيسية'),()=>window.openAdminRecordReview(
        lang==='ar'?item.title_ar:item.title_en,[[tr('Arabic title','العنوان العربي'),item.title_ar],
          [tr('English title','العنوان الإنجليزي'),item.title_en],[tr('Arabic description','الوصف العربي'),item.body_ar],
          [tr('English description','الوصف الإنجليزي'),item.body_en],[tr('Status','الحالة'),state],
          [tr('Schedule (UTC)','الجدولة (UTC)'),dates.textContent],[tr('Button URL','رابط الزر'),item.cta_url]]));
      const archived=Boolean(item.archived_at);
      if(!archived){
        action('icon-edit',tr('Edit','تعديل'),()=>homeEditItem(item));
        action(item.enabled?'icon-stop':'icon-plus',item.enabled?tr('Disable','تعطيل'):tr('Enable','تفعيل'),()=>homePatch(item.id,{enabled:!item.enabled}));
        const pin=action('icon-pin',item.pinned?tr('Unpin','إلغاء التثبيت'):tr('Pin','تثبيت'),()=>homePatch(item.id,{pinned:!item.pinned}));
        pin.setAttribute('aria-pressed',String(item.pinned));
        action('icon-up',tr('Move up','تحريك لأعلى'),()=>homeMove(item,'up',rows[position-1]),position===0||rows[position-1].pinned!==item.pinned);
        action('icon-down',tr('Move down','تحريك لأسفل'),()=>homeMove(item,'down',rows[position+1]),position===rows.length-1||rows[position+1].pinned!==item.pinned);
      }
      action(archived?'icon-restore':'icon-archive',archived?tr('Restore item','استعادة العنصر'):tr('Archive item','أرشفة العنصر'),async()=>{
        if(!await window.confirmAction(archived?tr('Restore this homepage item?','استعادة هذا العنصر؟'):
          tr('Archive and remove this item from the homepage?','أرشفة هذا العنصر وإخفاؤه من الصفحة الرئيسية؟')))return;
        await api('/api/admin/homepage/'+item.id+'/archive',{method:'PUT',body:JSON.stringify({archived:!archived})});
        await refreshHomepage(archived?tr('Item restored.','استُعيد العنصر.'):tr('Item archived.','أُرشف العنصر.'));
      });
      if(archived)action('icon-trash',tr('Delete archived item','حذف العنصر المؤرشف'),async()=>{
        if(!await window.confirmAction(tr('Permanently delete this archived item?','حذف هذا العنصر المؤرشف نهائيًا؟')))return;
        await api('/api/admin/homepage/'+item.id,{method:'DELETE'});
        await refreshHomepage(tr('Item deleted.','حُذف العنصر.'));
      });
      row.append(title,type,dates,status,actions);
      [...row.cells].forEach((cell,index)=>{cell.dataset.label=headings[index];});
      return row;
    }

    async function refreshHomepage(message){
      await loadAdminHomepage();
      if(document.getElementById('adminHomepageMessage'))apiMessage('adminHomepageMessage',message);
      await renderHomeCarousel();
    }
    async function homePatch(id,payload){
      await api('/api/admin/homepage/'+id,{method:'PATCH',body:JSON.stringify(payload)});
      await refreshHomepage(tr('Item updated.','تم تحديث العنصر.'));
    }
    async function homeMove(item,direction,adjacent){
      if(!adjacent)return;
      try{await api('/api/admin/homepage/'+item.id+'/move',{method:'POST',body:JSON.stringify({direction,adjacent_id:adjacent.id})});}
      catch(error){if(error.status===409)await loadAdminHomepage();throw error;}
      await refreshHomepage(tr('Order updated.','تم تحديث الترتيب.'));
    }

    function homeEditItem(item) {
      var set = function (id, v) { var node = document.getElementById(id); if (node) node.value = v == null ? '' : v; };
      set('homeTitleEn', item.title_en); set('homeTitleAr', item.title_ar);
      set('homeBodyEn', item.body_en); set('homeBodyAr', item.body_ar);
      set('homeType', item.item_type); set('homeBadge', item.badge || ''); set('homeIcon', item.icon || HOME_ICONS[0]);
      set('homeCtaEn', item.cta_label_en); set('homeCtaAr', item.cta_label_ar); set('homeCtaUrl', item.cta_url);
      set('homeSort', item.sort_order);
      set('homeStart', item.starts_at ? String(item.starts_at).slice(0,10) : ''); set('homeEnd', item.ends_at ? String(item.ends_at).slice(0,10) : '');
      var pin = document.getElementById('homePinned'); if (pin) pin.checked = !!item.pinned;
      home.editing = item.id;
      var submit = document.getElementById('homeSubmit'); if (submit) submit.textContent = tr('Save changes','حفظ التغييرات');
      const form=document.getElementById('adminHomepageForm');
      document.getElementById('homepageEditorTitle').textContent=tr('Edit homepage item','تعديل عنصر الصفحة الرئيسية');
      document.getElementById('homeImageCurrent').hidden=!item.has_image;
      const preview=document.getElementById('homeImagePreview');
      if(item.image_url)preview.src=item.image_url;else preview.removeAttribute('src');
      document.getElementById('homeImage').value='';
      form.openDialog();
    }
  
    let homepageArchiveOnly=false;
    function buildAdminHomepage(panel, rows) {
      panel.replaceChildren();
      var msg = el('div', 'api-message'); msg.id = 'adminHomepageMessage'; panel.append(msg);
      const wrap=el('div','table-wrap admin-responsive-table');
      const table=document.createElement('table');const head=table.createTHead().insertRow();
      const headings=[tr('Title','العنوان'),tr('Type','النوع'),tr('Schedule (UTC)','الجدولة (UTC)'),tr('Status','الحالة'),tr('Actions','الإجراءات')];
      for(const label of headings){const th=el('th','',label);th.scope='col';head.append(th);}
      const body=table.createTBody();body.id='adminHomepageBody';
      const empty=el('p','admin-feedback');wrap.append(table,empty);
      const archiveFilter=document.createElement('select');
      archiveFilter.add(new Option(tr('Current items','العناصر الحالية'),'current'));
      archiveFilter.add(new Option(tr('Archived items','العناصر المؤرشفة'),'archived'));
      archiveFilter.value=homepageArchiveOnly?'archived':'current';
      const filterLabel=el('label','field',tr('Show','عرض'));filterLabel.append(archiveFilter);
      function renderItems(){
        const selected=rows.filter(item=>Boolean(item.archived_at)===homepageArchiveOnly);
        body.replaceChildren(...selected.map((item,index)=>adminHomepageRow(item,index,selected,headings)));
        empty.hidden=Boolean(selected.length);
        empty.textContent=homepageArchiveOnly?tr('No archived items.','لا توجد عناصر مؤرشفة.'):tr('No current items.','لا توجد عناصر حالية.');
      }
      archiveFilter.onchange=()=>{homepageArchiveOnly=archiveFilter.value==='archived';renderItems();};
      renderItems();
  
      var form = document.createElement('form'); form.className = 'manage-form'; form.id = 'adminHomepageForm';
      form.append(homeField('homeTitleEn', tr('Title (EN)','العنوان (إنجليزي)'), 'input', { required: 'required', maxlength: '200' }));
      form.append(homeField('homeTitleAr', tr('Title (AR)','العنوان (عربي)'), 'input', { required: 'required', maxlength: '200' }));
      form.append(homeField('homeBodyEn', tr('Description (EN)','الوصف (إنجليزي)'), 'textarea', { maxlength: '1000' }));
      form.append(homeField('homeBodyAr', tr('Description (AR)','الوصف (عربي)'), 'textarea', { maxlength: '1000' }));
      var typeField = homeField('homeType', tr('Content type','نوع المحتوى'), 'select'); homeOptions(typeField.querySelector('select'), Object.keys(HOME_TYPE_LABEL).map(function (k) { return [k, homeLabel(HOME_TYPE_LABEL, k)]; })); form.append(typeField);
      var badgeField = homeField('homeBadge', tr('Badge','الشارة'), 'select'); homeOptions(badgeField.querySelector('select'), [['', tr('None','بدون')]].concat(Object.keys(HOME_BADGE_LABEL).map(function (k) { return [k, homeLabel(HOME_BADGE_LABEL, k)]; }))); form.append(badgeField);
      var iconField = homeField('homeIcon', tr('Icon','الأيقونة'), 'select'); homeOptions(iconField.querySelector('select'), HOME_ICONS.map(function (i) { return [i, i.replace('icon-', '')]; })); form.append(iconField);
      form.append(homeField('homeCtaEn', tr('CTA label (EN)','نص الزر (إنجليزي)'), 'input', { maxlength: '80' }));
      form.append(homeField('homeCtaAr', tr('CTA label (AR)','نص الزر (عربي)'), 'input', { maxlength: '80' }));
      form.append(homeField('homeCtaUrl', tr('CTA URL','رابط الزر'), 'input', { maxlength: '500', placeholder: 'https://… or /path' }));
      form.append(homeField('homeSort', tr('Order','الترتيب'), 'input', { type: 'number', min: '0', max: '100000' }));
      form.append(homeField('homeStart', tr('Starts on (UTC)','يبدأ في (UTC)'), 'input', { type: 'date' }));
      form.append(homeField('homeEnd', tr('Ends on (UTC)','ينتهي في (UTC)'), 'input', { type: 'date' }));
      form.append(homeField('homeImage', tr('Image (optional, ≤3 MB)','صورة (اختياري، ≤3 ميجابايت)'), 'input', { type: 'file', accept: 'image/png,image/jpeg,image/webp' }));
      var pinRow = el('label', 'checkbox-row'); var pin = document.createElement('input'); pin.type = 'checkbox'; pin.id = 'homePinned'; pinRow.append(pin, el('span', '', tr('Pinned / featured','مثبّت / مميّز'))); form.append(pinRow);
      const currentImage=el('div','homepage-admin-image');currentImage.id='homeImageCurrent';currentImage.hidden=true;
      const preview=document.createElement('img');preview.id='homeImagePreview';preview.alt=tr('Current image','الصورة الحالية');
      const remove=el('button','button ghost small',tr('Remove image','إزالة الصورة'));remove.type='button';
      remove.onclick=async()=>{
        const id=home.editing;if(!id||!await window.confirmAction(tr('Remove the current image?','إزالة الصورة الحالية؟')))return;
        try{
          const result=await api('/api/admin/homepage/'+id+'/image',{method:'DELETE'});
          const item=rows.find(row=>row.id===id);if(item)Object.assign(item,result);
          currentImage.hidden=true;preview.removeAttribute('src');await renderHomeCarousel();
        }
        catch(error){formStatus.textContent=error.message;}
      };
      currentImage.append(preview,remove);form.append(currentImage);
      const formStatus=el('p','admin-feedback');formStatus.setAttribute('role','status');form.append(formStatus);
      const submit = el('button', 'button', tr('Add item','إضافة عنصر')); submit.type = 'submit'; submit.id = 'homeSubmit';form.append(submit);
      const editor=el('div','homepage-admin-editor admin-filters');editor.append(filterLabel);panel.append(editor);
      const dialog=window.mountFormDialog(editor,form,tr('Homepage item','عنصر الصفحة الرئيسية'),tr('Add homepage item','إضافة عنصر للصفحة الرئيسية'));
      dialog.setAttribute('aria-labelledby','homepageEditorTitle');dialog.querySelector('h2').id='homepageEditorTitle';
      form.dialogTrigger.onclick=()=>{
        home.editing=null;form.reset();currentImage.hidden=true;formStatus.textContent='';
        dialog.querySelector('h2').textContent=tr('Add homepage item','إضافة عنصر للصفحة الرئيسية');
        submit.textContent=tr('Add item','إضافة عنصر');form.openDialog();
      };
      dialog.addEventListener('close',()=>{formStatus.textContent='';});
      panel.append(wrap);

      form.onsubmit = async function (event) {
        event.preventDefault();
        const existing=rows.find(row=>row.id===home.editing);
        const schedule=(id,field,time)=>{
          const date=value(id);if(!date)return null;
          return existing?.[field]?.slice(0,10)===date?existing[field]:date+time;
        };
        var payload = {
          item_type: value('homeType'), badge: value('homeBadge') || null,
          title_en: value('homeTitleEn'), title_ar: value('homeTitleAr'),
          body_en: value('homeBodyEn'), body_ar: value('homeBodyAr'),
          cta_label_en: value('homeCtaEn') || null, cta_label_ar: value('homeCtaAr') || null,
          cta_url: value('homeCtaUrl') || null, icon: value('homeIcon') || null,
          pinned: pin.checked,
          starts_at: schedule('homeStart','starts_at','T00:00:00Z'),
          ends_at: schedule('homeEnd','ends_at','T23:59:59.999Z')
        };
        var sort = value('homeSort'); if (sort !== '') payload.sort_order = Number(sort);
        const file=document.getElementById('homeImage').files[0];
        if(file&&file.size>3*1024*1024){formStatus.textContent=tr('The image must be 3 MB or smaller.','يجب ألا تتجاوز الصورة 3 ميجابايت.');return;}
        const editing=home.editing;
        submit.disabled=true;formStatus.textContent='';
        try {
          const saved=await api('/api/admin/homepage'+(editing?'/'+editing:''),{method:editing?'PATCH':'POST',body:JSON.stringify(payload)});
          home.editing=saved.id;
          if(file){
            const data=new FormData();data.append('file',file);
            try{await api('/api/admin/homepage/'+saved.id+'/image',{method:'POST',body:data});}
            catch(error){
              submit.textContent=tr('Save changes','حفظ التغييرات');
              formStatus.textContent=tr('The item was saved. Image upload failed: ','حُفظ العنصر. تعذّر رفع الصورة: ')+error.message;
              await renderHomeCarousel();return;
            }
          }
          dialog.close();
          await refreshHomepage(editing?tr('Item updated.','تم تحديث العنصر.'):tr('Item added.','تمت إضافة العنصر.'));
        }catch(error){formStatus.textContent=error.message;}
        finally{submit.disabled=false;}
      };
    }
  
    async function loadAdminHomepage() {
      var panel = document.getElementById('adminHomepagePanel');
      if (!panel) return;
      try { var rows = await api('/api/admin/homepage', { cache: 'no-store' }); buildAdminHomepage(panel, rows); }
      catch (error) {
        const retry=el('button','button ghost',tr('Try again','حاول مجددًا'));retry.type='button';retry.onclick=loadAdminHomepage;
        panel.replaceChildren(textElement('p',error.message),retry);
      }
    }
    ADMIN_LOADERS.homepage = loadAdminHomepage;
  
    var prevHomePrefs = applyPrefs;
    applyPrefs = function () { prevHomePrefs(); if (home.items.length) { homeRenderCards(); homeUpdate(); } };
  
    function homeKick() { renderHomeCarousel().catch(function () {}); }
    if (document.readyState === 'complete') homeKick(); else window.addEventListener('load', homeKick, { once: true });
    window.setTimeout(homeKick, 900);
    window.setTimeout(homeKick, 2600);
    document.addEventListener('visibilitychange', function () { if (document.getElementById('landing')?.classList.contains('active')) homeKick(); });
    window.addEventListener('focus', homeKick);
})();


/* TEST: administrator-defined payment/bank settings; no automatic checkout. */
(() => {
  const billingTab = document.querySelector('#adminNav [data-admin-view="billing"]');
  const panel = document.querySelector('[data-admin-panel="billing"]');
  if (!panel || !billingTab) return;
  const host = document.createElement('section');
  host.id = 'dynamicPaymentProviders';
  host.className = 'admin-section dynamic-payment-providers';
  panel.prepend(host);
  let revision = 0;
  let activeSlug = '';
  const tr = (en, ar) => (typeof lang !== 'undefined' && lang === 'ar') ? ar : en;
  const el = (tag, text='', cls='') => {
    const node = document.createElement(tag);
    node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const button = (label, handler, cls='button small') => {
    const b=el('button',label,cls);
    b.type='button';
    b.addEventListener('click',handler);
    return b;
  };
  const categories=[
    ['bank',tr('Bank','بنك')],['wallet',tr('Wallet','محفظة')],
    ['processor',tr('Payment service','خدمة دفع')],
    ['crypto',tr('Digital asset service','خدمة أصول رقمية')],
    ['other',tr('Other / custom','أخرى / مخصّصة')]
  ];
  const modes=[
    ['manual',tr('Manual transfer + receipt review','تحويل يدوي مع مراجعة إيصال')],
    ['hosted',tr('Provider-hosted payment link (configuration only)','رابط دفع لدى مزوّد (إعداد فقط)')],
    ['api',tr('API integration (credentials only)','API (حفظ بيانات الربط فقط)')]
  ];
  const environments=[['test',tr('Test / Sandbox','تجريبي / Sandbox')],
                      ['live',tr('Live credentials — storage only','مفاتيح حقيقية — تخزين فقط')]];
  const fieldKinds=[
    ['text',tr('Text / identifier','نص / معرّف')],
    ['secret',tr('Secret / API key','مفتاح سري / API')],
    ['url',tr('URL','رابط')]
  ];
  const presets=[
    ['merchant_id','Merchant ID','text'],
    ['security_key','Security / signing key','secret'],
    ['api_key','API key','secret'],
    ['webhook_secret','Webhook signing secret','secret'],
    ['iban','IBAN','text'],
    ['swift_bic','SWIFT / BIC','text'],
    ['bank_name','Bank name','text'],
    ['account_name','Account holder','text'],
    ['account_number','Account number','text'],
    ['payment_url','Hosted checkout URL','url']
  ];
  // Templates are editable EXAMPLES, never an allowed-provider list.
  const providerExamples=[
    {code:'custom',name:tr('Another company / custom','شركة أخرى / مخصّصة'),label:'',slug:'',
     category:'other',mode:'manual',fields:[]},
    {code:'paypal',name:'PayPal',label:'PayPal',slug:'paypal',
     category:'processor',mode:'api',fields:[['merchant_id','Merchant ID','text'],['client_id','Client ID','text'],['client_secret','Client secret','secret'],['webhook_id','Webhook ID','text']]},
    {code:'stripe',name:'Stripe',label:'Stripe',slug:'stripe',
     category:'processor',mode:'api',fields:[['publishable_key','Publishable key','text'],['secret_key','API secret key','secret'],['webhook_secret','Webhook signing secret','secret']]},
    {code:'cryptomus',name:'Cryptomus',label:'Cryptomus',slug:'cryptomus',
     category:'crypto',mode:'api',fields:[['merchant_id','Merchant ID','text'],['payment_api_key','Payment API key','secret'],['payout_api_key','Payout API key (optional)','secret']]},
    {code:'bank',name:tr('Bank transfer template','نموذج حساب بنكي'),label:'',slug:'',
     category:'bank',mode:'manual',fields:[['bank_name','Bank name','text'],['account_name','Account holder','text'],['account_number','Account number','text'],['iban','IBAN (optional)','text'],['swift_bic','SWIFT/BIC (optional)','text']]},
    {code:'wallet',name:tr('Wallet / mobile money template','نموذج محفظة إلكترونية'),label:'',slug:'',
     category:'wallet',mode:'manual',fields:[['wallet_name','Wallet name','text'],['account_name','Account name','text'],['account_reference','Wallet / account reference','text']]}
  ];
  function selectInput(label,options,defaultValue){
    const wrap=el('label',label),s=el('select');
    for(const [value,name] of options){
      const option=el('option',name);option.value=value;s.append(option);
    }
    s.value=defaultValue||options[0][0];
    wrap.append(s);return {wrap,input:s};
  }
  function textInput(label,value='',maxLength=100){
    const wrap=el('label',label),i=el('input');
    i.type='text';i.value=value;i.maxLength=maxLength;i.autocomplete='off';wrap.append(i);
    return {wrap,input:i};
  }

  function stripeTestTools(card,actions){
    const feedback=el('p',tr('Stripe TEST uses the same checkout system as LIVE.',
      'يستخدم Stripe TEST نفس نظام الدفع المستخدم في LIVE.'),'dynamic-provider-feedback');
    const verify=button(tr('Verify Stripe TEST API','فحص اتصال Stripe التجريبي'),async()=>{
      verify.disabled=true;
      try{
        const result=await api('/api/admin/payment-gateways/profiles/stripe/verify',{method:'POST'});
        feedback.textContent=result.verified
          ?tr('Stripe API verified: ','تم التحقق من Stripe API: ')+(result.account_id||result.environment)
          :result.message||result.result;
      }catch(error){feedback.textContent=error.message;}finally{verify.disabled=false;}
    },'button small');
    const checkout=button(tr('Open unified Stripe TEST checkout','فتح دفع Stripe التجريبي الموحد'),async()=>{
      checkout.disabled=true;
      try{
        const plans=await api('/api/plans');
        const choices=Array.isArray(plans)?plans:(plans.plans||[]);
        const plan=choices.find(p=>p.active!==false&&p.price_cents>0&&p.currency==='USD');
        if(!plan)throw Error(tr('No active USD paid plan configured','لا توجد خطة مدفوعة نشطة بالدولار'));
        if(typeof window.beginCheckout!=='function')throw Error('Checkout interface unavailable');
        await window.beginCheckout(plan.id,'stripe-test');
      }catch(error){feedback.textContent=error.message;}finally{checkout.disabled=false;}
    },'button small');
    actions.append(verify,checkout);card.append(feedback);
  }

  async function load(){
    const sequence=++revision;
    if(!['admin','owner'].includes(currentUser?.role))return;
    host.replaceChildren(el('h2',tr('Payment methods & banks','طرق الدفع والبنوك')),
      el('p',tr('One catalogue for bank accounts, wallets, processors and drafts. Payment settings are not a substitute for a verified payment connection. No saved transaction is deleted by disabling a method.',
       'جميع البنوك والمحافظ ومزودي الدفع والمسودات في قائمة إدارة واحدة. حفظ بيانات الربط لا يعني تشغيل التحصيل تلقائيًا، وتعطيل الوسيلة لا يحذف المدفوعات السابقة.')));
    let data,catalogue,legacy;
    try{
      [data,catalogue,legacy]=await Promise.all([
        api('/api/admin/payment-gateways/profiles',{cache:'no-store'}),
        api('/api/admin/payment-gateways/method-catalog',{cache:'no-store'}),
        api('/api/admin/finance/methods',{cache:'no-store'})
      ]);
    }catch(error){
      if(sequence===revision)host.append(el('p',error.message,'api-message'));
      return;
    }
    if(sequence!==revision)return;
    const entries=catalogue.methods||[];
    const profileMap=new Map((data.profiles||[]).map(p=>[p.slug,p]));
    const legacyMap=new Map((legacy||[]).map(p=>[p.id,p]));
    const toolbar=el('div','','admin-payment-catalog-toolbar');
    const search=el('input');search.type='search';
    search.placeholder=tr('Search payment methods and banks','بحث في جميع وسائل الدفع والبنوك');
    search.setAttribute('aria-label',search.placeholder);
    const state=el('select');
    for(const [key,title] of [
      ['all',tr('All methods','كل الوسائل')],
      ['enabled',tr('Enabled for customers','مفعلة للعملاء')],
      ['disabled',tr('Disabled / drafts','معطلة / مسودات')]
    ]){const option=el('option',title);option.value=key;state.append(option);}
    const add=button(tr('+ Add payment provider','+ إضافة وسيلة دفع'),()=>editor(null),'button small');
    add.id='dynamicProviderAdd';
    const addBank=button(tr('+ Add bank / wallet','+ إضافة بنك / محفظة'),()=>{
      if(!window.adminFinanceLegacyUI?.add)return;
      window.adminFinanceLegacyUI.add(load);
    },'button ghost small');
    toolbar.append(search,state,add,addBank);host.append(toolbar);
    const count=el('p','','dynamic-provider-hint'),list=el('div','','admin-payment-catalog');
    host.append(count,list);
    const detail=el('div','','dynamic-provider-cards');
    detail.hidden=true;host.append(detail);
    if(!profileMap.has('stripe')){
      toolbar.append(button(tr('Check saved Stripe TEST settings','فحص إعدادات Stripe التجريبية المحفوظة'),()=>{
        detail.hidden=false;detail.replaceChildren();
        const actions=el('div','','dynamic-provider-actions');
        stripeTestTools(detail,actions);detail.append(actions);
        detail.scrollIntoView({behavior:'smooth',block:'nearest'});
      },'button ghost small'));
    }
    const statusText=entry=>
      entry.status==='suspended'?tr('Suspended','معلقة'):
      entry.customer_checkout_enabled?tr('Enabled for new customers','مفعلة للعملاء'):
      entry.status==='api_verified'?tr('API verified','اتصال API موثّق'):
      entry.status==='configured_unverified'?tr('Configured, not verified','إعداد محفوظ غير موثق'):
      entry.status==='draft'?tr('Draft','مسودة'):
      entry.status==='disabled_existing'?tr('Disabled','معطلة'):
      tr('Saved — inactive','محفوظة — غير مفعلة');
    const run=async(buttonNode,work)=>{
      buttonNode.disabled=true;
      try{await work();}catch(err){host.append(el('p',err.message||String(err),'api-message'));}
      finally{buttonNode.disabled=false;}
    };
    function showSelected(){
      detail.replaceChildren();
      const profile=data.profiles.find(p=>p.slug===activeSlug);
      if(!profile){
        detail.append(el('div',tr('Select a saved provider, or add any new bank or service.',
          'اختر بنكًا أو خدمة محفوظة، أو اضغط «إضافة جديد» لإضافة أي شركة.'),'dynamic-provider-empty'));
        return;
      }
      const card=el('article','','dynamic-provider-card');
      const head=el('div','','dynamic-provider-summary');
      const icon=el('span',profile.category==='bank'?'▦':profile.category==='wallet'?'◈':'◇','dynamic-provider-symbol');
      icon.setAttribute('aria-hidden','true');
      const names=el('div');
      names.append(el('h3',profile.label),
        el('p',profile.category+' · '+profile.connection_mode+' · '+profile.environment));
      head.append(icon,names);
      const fields=profile.fields.filter(f=>f.configured).length;
      const status=el('span',profile.api_verified?tr('Stripe API verified','اتصال Stripe API موثّق'):profile.configured?tr('Fields saved','الحقول محفوظة'):tr('Incomplete draft','مسودة غير مكتملة'),
        'dynamic-provider-status');
      head.append(status);
      card.append(head,
        el('p',tr('Stored fields: ','الحقول المحفوظة: ')+fields+' / '+profile.fields.length,
           'dynamic-provider-description'),
        el('p',profile.slug==='stripe'
          ?(profile.checkout_enabled
            ?(profile.environment==='test'
              ?tr('Stripe TEST checkout ready · no real subscription activation.',
                  'Stripe TEST جاهز للاختبار · لا يُفعّل اشتراكات حقيقية.')
              :tr('Stripe LIVE checkout enabled · signed webhook confirmation required to activate subscriptions.',
                  'Stripe LIVE مفعّل · يلزم تأكيد Webhook الموقّع لتفعيل الاشتراكات.'))
            :tr('Stripe checkout is not ready. Check the active mode, API key, webhook secret and suspension state.',
                'Stripe غير جاهز للدفع. راجع البيئة والمفتاح وسر Webhook وحالة التعليق.'))
          :tr('Saved connection details · customer checkout requires activation.',
              'بيانات الربط محفوظة · يلزم تفعيل وسيلة الدفع للعملاء.'),
          'dynamic-provider-hint'));
      const actions=el('div','','dynamic-provider-actions');
      actions.append(button(tr('Edit connection','تعديل بيانات الربط'),()=>editor(profile),'button small'));
      const verifyFeedback=el('p',profile.api_verified
        ?tr('Last successful Stripe API verification: ','آخر تحقق ناجح من Stripe API: ')+(profile.verified_at||'')+
          tr(' · Checkout and webhook not verified.',' · لم يتم التحقق من Checkout وWebhook.')
        :tr('Not checked yet.','لم يتم التحقق بعد.'),'dynamic-provider-feedback');
      verifyFeedback.setAttribute('role','status');
      const verifyProfile=button(tr('Verify connection / details','التحقق من الربط / البيانات'),async()=>{
        verifyProfile.disabled=true;
        verifyFeedback.textContent=tr('Checking saved details…','جارٍ فحص البيانات المحفوظة…');
        try{
          const result=await api('/api/admin/payment-gateways/profiles/'+encodeURIComponent(profile.slug)+'/verify',{method:'POST'});
          if(result.result==='api_verified'){
            verifyFeedback.textContent=tr('Stripe API verified (','تم توثيق اتصال Stripe API (')+
              (result.environment||'')+' · '+(result.account_id||'')+
              tr('). Checkout and webhook are NOT verified.','‎). الدفع والويب هوك لم يتم التحقق منهما.');
            status.textContent=tr('Stripe API verified','اتصال Stripe API موثّق');
            const currentEntry=entries.find(entry=>entry.source==='dynamic'&&entry.slug===profile.slug);
            if(currentEntry){
              currentEntry.status='api_verified';
              render();
            }
          }else if(result.result==='manual_review_required'){
            verifyFeedback.textContent=tr(
              'Fields complete — bank/wallet ownership and receiving ability require independent manual confirmation.',
              'الحقول مكتملة، لكن ملكية الحساب البنكي/المحفظة وإمكانية الاستلام تتطلب تأكيدًا يدويًا مستقلًا.');
          }else if(result.result==='incomplete'){
            verifyFeedback.textContent=tr('Missing required fields: ','الحقول المطلوبة الناقصة: ')+(result.missing_fields||[]).join(', ');
          }else{
            verifyFeedback.textContent=tr('Not verified: ','لم يتم التحقق: ')+(result.message||result.result||'');
          }
        }catch(error){verifyFeedback.textContent=tr('Verification failed: ','فشل التحقق: ')+(error.message||String(error));}
        finally{verifyProfile.disabled=false;}
      },'button ghost small');
      actions.append(verifyProfile);
      card.append(verifyFeedback);

      if(profile.connection_mode==='api'){
        card.append(el('p',tr('API credentials remain encrypted. TEST checkout never activates paid subscriptions.',
          'مفاتيح API مشفرة، ودفع TEST لا يفعّل اشتراكات مدفوعة.'),'dynamic-provider-hint'));
        if(profile.slug==='stripe'){
          const endpoint=location.origin+'/api/billing/stripe/webhook';
          card.append(el('p',tr('Stripe webhook destination: ','عنوان Stripe Webhook: ')+endpoint,'dynamic-provider-hint'));
        }
        if(profile.slug==='stripe'&&profile.environment==='test'){
          stripeTestTools(card,actions);
        }
      }else{
        actions.append(button(tr('Configure customer checkout','إعداد الدفع للعملاء'),
          ()=>publishDialog(profile),'button small'));
        if(profile.publication?.published){
          actions.append(button(tr('Disable checkout','إيقاف الدفع'),async()=>{
            if(typeof window.confirmAction!=='function')return;
            if(!await window.confirmAction(tr('Disable this payment method for new orders?',
              'إيقاف وسيلة الدفع للطلبات الجديدة؟')))return;
            try{
              await api('/api/admin/payment-gateways/profiles/'+encodeURIComponent(profile.slug)+'/publish',{method:'DELETE'});
              await load();
            }catch(e){detail.append(el('p',e.message));}
          },'button ghost small'));
        }
      }
      actions.append(button(tr('Delete draft','حذف المسودة'),async()=>{
        if(typeof window.confirmAction!=='function')return;
        if(!await window.confirmAction(tr('Delete saved settings for '+profile.label+'? Existing payment records will remain untouched.',
          'حذف إعدادات '+profile.label+'؟ ستبقى جميع سجلات الدفع الحالية دون تغيير.')))return;
        try{
          await api('/api/admin/payment-gateways/profiles/'+encodeURIComponent(profile.slug),{method:'DELETE'});
          activeSlug='';await load();
        }catch(error){detail.append(el('p',error.message,'dynamic-provider-feedback'));}
      },'button ghost small'));
      card.append(actions);
      detail.append(card);
    }

    function render(){
      list.replaceChildren();
      const q=search.value.trim().toLowerCase();
      const filtered=entries.filter(entry=>{
        if(state.value==='enabled'&&!entry.customer_checkout_enabled)return false;
        if(state.value==='disabled'&&entry.customer_checkout_enabled)return false;
        return !q||[entry.label,entry.category,entry.slug,entry.connection_mode].some(v=>
          String(v||'').toLowerCase().includes(q));
      });
      count.textContent=tr('Methods displayed: ','الوسائل المعروضة: ')+filtered.length+' / '+entries.length;
      const wrap=el('div','','table-wrap finance-table-wrap'),table=el('table','','finance-table finance-methods-table');
      table.setAttribute('aria-label',tr('Payment methods and bank connections','وسائل الدفع والبنوك المربوطة'));
      const thead=el('thead'),head=el('tr');
      for(const label of [tr('Payment method / bank','وسيلة الدفع / البنك'),tr('Type','النوع'),tr('Connection','طريقة الربط'),tr('Environment','البيئة'),tr('Status','الحالة'),tr('Actions','الإجراءات')]){
        const th=el('th',label);th.scope='col';head.append(th);
      }
      thead.append(head);const tbody=el('tbody');table.append(thead,tbody);wrap.append(table);list.append(wrap);
      if(!filtered.length){const row=el('tr'),cell=el('td',tr('No matching methods','لا توجد وسائل مطابقة'),'finance-empty');cell.colSpan=6;row.append(cell);tbody.append(row);return;}
      for(const entry of filtered){
        const row=el('tr');
        const info=el('td','','finance-method-name');info.append(el('strong',entry.label));
        const category=categories.find(([value])=>value===entry.category)?.[1]||entry.category||'—';
        const mode=entry.source==='legacy'?tr('Existing method','وسيلة سابقة'):
          entry.connection_mode==='api'?'API':entry.connection_mode==='manual'?tr('Manual transfer','تحويل يدوي'):tr('Hosted link','رابط دفع');
        const badge=el('span',statusText(entry),'finance-status');
        badge.dataset.status=entry.status==='api_verified'?'paid':entry.customer_checkout_enabled?'paid':'disabled';
        const stateCell=el('td');stateCell.append(badge);
        row.append(info,el('td',category),el('td',mode),el('td',entry.environment==='live'?tr('Live','حقيقي'):entry.environment==='test'?tr('Test','تجريبي'):'—'),stateCell);
        const actions=el('div','','admin-payment-entry-actions');
        const profile=entry.source==='dynamic'?profileMap.get(entry.slug):null;
        const method=entry.source==='legacy'?legacyMap.get(entry.method_id):null;
        if(profile){
          actions.append(button(tr('Preview / tools','معاينة / أدوات'),()=>{
            activeSlug=profile.slug;detail.hidden=false;showSelected();
            detail.scrollIntoView({behavior:'smooth',block:'nearest'});
          },'button ghost small'));
          actions.append(button(tr('Edit','تعديل'),()=>editor(profile),'button ghost small'));
          const suspend=button(profile.admin_suspended?tr('Resume','تنشيط'):tr('Suspend','تعليق'),()=>run(suspend,async()=>{
            if(!await window.confirmAction(profile.admin_suspended
              ?tr('Resume this saved provider? This does not enable real charges or publish customer checkout.','تنشيط ملف المزود؟ لا يفعّل هذا تحصيل أموال حقيقية أو ينشر الدفع للعملاء.')
              :tr('Suspend this provider and stop new checkouts? Existing payments remain.','تعليق هذا المزود وإيقاف طلبات الدفع الجديدة؟ تبقى المعاملات السابقة محفوظة.')))return;
            await api('/api/admin/payment-gateways/profiles/'+encodeURIComponent(profile.slug)+'/suspension',{
              method:'POST',body:JSON.stringify({suspended:!profile.admin_suspended})});
            await load();
          }),'button ghost small');
          actions.append(suspend);
          if(profile.publication?.published){
            const disable=button(tr('Suspend','تعليق'),()=>run(disable,async()=>{
              if(!await window.confirmAction(tr('Suspend this checkout for new orders? Paid records remain.',
                'تعليق هذه الوسيلة للطلبات الجديدة؟ تبقى المدفوعات القديمة محفوظة.')))return;
              await api('/api/admin/payment-gateways/profiles/'+encodeURIComponent(profile.slug)+'/publish',{method:'DELETE'});
              detail.hidden=true;await load();
            }),'button ghost small');
            actions.append(disable);
          }else if(profile.connection_mode!=='api'){
            actions.append(button(tr('Configure / enable','إعداد / تفعيل'),()=>publishDialog(profile),'button ghost small'));
          }
          const remove=button(tr('Delete','حذف'),()=>run(remove,async()=>{
            if(!await window.confirmAction(tr('Delete this provider draft? Previously paid orders and historic methods remain.',
              'حذف مسودة هذا المزوّد؟ تبقى عمليات الدفع السابقة محفوظة.')))return;
            await api('/api/admin/payment-gateways/profiles/'+encodeURIComponent(profile.slug),{method:'DELETE'});
            if(activeSlug===profile.slug){activeSlug='';detail.hidden=true;}await load();
          }),'button ghost small');
          actions.append(remove);
        }else if(method&&!method.dynamic_profile){
          actions.append(button(tr('Preview','معاينة'),()=>window.adminFinanceLegacyUI?.preview(method),'button ghost small'));
          actions.append(button(tr('Edit','تعديل'),()=>window.adminFinanceLegacyUI?.edit(method,load),'button ghost small'));
          const toggle=button(method.enabled?tr('Suspend','تعليق'):tr('Enable','تفعيل'),
            ()=>run(toggle,()=>window.adminFinanceLegacyUI.toggle(method,load)),'button ghost small');
          actions.append(toggle);
          {
            const remove=button(tr('Delete','حذف'),()=>run(remove,
              ()=>window.adminFinanceLegacyUI.remove(method,load)),'button ghost small');
            actions.append(remove);
          }
        }else{
          actions.append(el('small',tr('Historical linked method — protected','وسيلة مرتبطة محفوظة تاريخيًا')));
        }
        const actionCell=el('td');actionCell.append(actions);row.append(actionCell);tbody.append(row);
      }
    }
    search.oninput=render;state.onchange=render;render();
    if(activeSlug&&profileMap.has(activeSlug)){
      detail.hidden=false;showSelected();
    }
  }

  async function publishDialog(profile){
    const popup=el('dialog','','dynamic-provider-dialog dynamic-provider-publish-dialog');
    popup.setAttribute('aria-modal','true');
    const heading=el('div','','dynamic-provider-modal-head');
    heading.append(el('h2',tr('Activate verified-receipt checkout','تفعيل الدفع بمراجعة الإيصال')),
      button('×',()=>popup.close(),'dynamic-provider-close'));
    popup.append(heading,el('p',tr(
      'This offers real receiving details or a hosted link to TEST customers. Payments do not activate subscriptions until an administrator verifies the receipt. Never pay real money when testing.',
      'تظهر بيانات الاستلام أو رابط الدفع لعملاء TEST. لا تُفعّل الاشتراكات حتى تتحقق الإدارة من الإيصال. لا تدفع أموالًا حقيقية أثناء الاختبار.'),
      'dynamic-provider-modal-lead'));
    const form=el('form','','dynamic-provider-form manage-form');
    const currency=selectInput(tr('Currency','العملة'),[['USD','USD'],['GBP','GBP'],['EUR','EUR'],['YER','YER']],'USD');
    const notes=el('label',tr('Payment instructions for customers','تعليمات الدفع للعملاء'));
    const instruction=el('textarea');instruction.required=true;instruction.minLength=10;instruction.maxLength=1000;instruction.rows=4;
    notes.append(instruction);
    form.append(currency.wrap,notes);
    let plan=null;
    if(profile.connection_mode==='hosted'){
      const response=await api('/api/plans');
      const items=Array.isArray(response)?response:(response.plans||[]);
      const candidates=items.filter(p=>p.active!==false&&p.currency==='USD'&&p.price_cents>0);
      plan=selectInput(tr('Subscription plan for this link','الخطة المرتبطة بالرابط'),
        [['',tr('Choose a plan','اختر خطة')],...candidates.map(p=>[String(p.id),p.name])],'');
      plan.input.required=true;form.append(plan.wrap);
    }
    const consent=el('label',tr('I confirmed the account/link details and will verify actual payment before activating any subscription.',
      'أؤكد صحة حساب الاستلام أو الرابط وسأتحقق من وصول المال قبل تفعيل أي اشتراك.'),'dynamic-provider-consent');
    const checked=el('input');checked.type='checkbox';checked.required=true;consent.prepend(checked);
    const actions=el('div','','dynamic-provider-actions');
    const save=el('button',tr('Enable for TEST','تفعيل في TEST'),'button');save.type='submit';
    actions.append(save,button(tr('Cancel','إلغاء'),()=>popup.close(),'button ghost small'));
    const error=el('p','','dynamic-provider-feedback');
    form.append(consent,error,actions);popup.append(form);document.body.append(popup);
    popup.addEventListener('close',()=>popup.remove(),{once:true});
    popup.showModal();
    form.addEventListener('submit',async event=>{
      event.preventDefault();save.disabled=true;
      try{
        const payload={
          currency:currency.input.value,
          instructions:instruction.value.trim(),
          plan_id:plan?Number(plan.input.value):null,
          confirmed_receiving_details:true
        };
        const result=await api('/api/admin/payment-gateways/profiles/'+encodeURIComponent(profile.slug)+
          '/publish',{method:'POST',body:JSON.stringify(payload)});
        if(!result.published)throw new Error(tr('Checkout was not enabled','لم يتم تفعيل وسيلة الدفع'));
        popup.close();activeSlug=profile.slug;await load();
      }catch(e){error.textContent=e.message;save.disabled=false;}
    });
  }

  function editor(profile){
    document.querySelectorAll('dialog.dynamic-provider-dialog').forEach(d=>d.close());
    const area=el('dialog','','dynamic-provider-dialog dynamic-provider-editor');
    area.setAttribute('aria-modal','true');
    area.setAttribute('aria-labelledby','dynamicProviderModalTitle');
    const header=el('div','','dynamic-provider-modal-head');
    const titles=el('div');
    const caption=el('span',tr('PAYMENT CONNECTION','إعداد وسيلة الدفع'),'dynamic-provider-eyebrow');
    const modalTitle=el('h2',profile?tr('Edit provider settings','تعديل بيانات الشركة'):tr('Add bank or payment service','إضافة بنك أو خدمة دفع'));
    modalTitle.id='dynamicProviderModalTitle';
    titles.append(caption,modalTitle);
    const close=button('×',()=>area.close(),'dynamic-provider-close');
    close.setAttribute('aria-label',tr('Close without saving','إغلاق دون حفظ'));
    header.append(titles,close);
    area.append(header,el('p',tr('Set up any provider. Fields marked Required are mandatory for that provider; secrets remain encrypted. Never enter banking passwords, OTP/2FA codes or card information.',
        'حدد بيانات أي شركة أو بنك. يمكنك اختيار الحقول المطلوبة، وتبقى المفاتيح السرية مشفّرة. لا تدخل كلمات مرور البنك أو رموز OTP أو بيانات البطاقات.'),'dynamic-provider-modal-lead'));
    const form=el('form','','dynamic-provider-form manage-form');
    form.autocomplete='off';
    let templatePicker=null;
    if(!profile){
      const template=selectInput(tr('Optional ready-made example (you can change its company name and fields)','اختر نموذجًا اختياريًا (يمكن تعديل اسم الشركة وكل الحقول)'),
        providerExamples.map(p=>[p.code,p.name]),'custom');
      templatePicker=template.input;
      form.append(template.wrap);
    }
    const name=textInput(tr('Provider / bank name','اسم البنك أو خدمة الدفع'),profile?.label||'',100);
    const slug=textInput(tr('Unique code in English, e.g. bank_uk or my_wallet','رمز مميز بالإنجليزية مثل bank_uk أو my_wallet'),profile?.slug||'',60);
    slug.input.pattern='[a-z][a-z0-9_-]{1,59}';
    slug.input.required=true;name.input.required=true;
    if(profile)slug.input.readOnly=true;
    const category=selectInput(tr('Provider category','نوع الخدمة'),categories,profile?.category||'bank');
    const mode=selectInput(tr('How this provider would be used','طريقة استخدام الخدمة'),modes,profile?.connection_mode||'manual');
    const environment=selectInput(tr('Credential environment','بيئة مفاتيح الربط'),environments,profile?.environment||'test');
    form.append(name.wrap,slug.wrap,category.wrap,mode.wrap,environment.wrap);
    form.append(el('h4',tr('Custom connection fields','حقول الربط المخصّصة')));
    const rows=el('div','','dynamic-provider-fields');form.append(rows);
    const rowControls=[];
    function addField(field={}){
      if(rowControls.filter(r=>r.element.isConnected).length>=30)return;
      const row=el('div','','dynamic-provider-field');
      const key=textInput(tr('Field code (English)','رمز الحقل بالإنجليزية'),field.key||'',48);
      key.input.required=true;key.input.pattern='[a-z][a-z0-9_]{1,47}';
      const label=textInput(tr('Field label','اسم الحقل'),field.label||'',100);label.input.required=true;
      const kind=selectInput(tr('Field type','نوع الحقل'),fieldKinds,field.kind||'text');
      const required=el('label',tr('Required','مطلوب'),'dynamic-provider-check');
      const requiredInput=el('input');requiredInput.type='checkbox';requiredInput.checked=Boolean(field.required);required.prepend(requiredInput);
      const valueWrap=el('label',tr('Value / connection credential','القيمة / بيانات الربط'));
      const value=el('input');value.autocomplete='off';value.maxLength=2048;
      value.value=(field.kind==='secret')?'':(field.value||'');
      valueWrap.append(value);
      const clear=el('label',tr('Erase saved secret','مسح المفتاح المحفوظ'),'dynamic-provider-check');
      const clearInput=el('input');clearInput.type='checkbox';clear.prepend(clearInput);
      clearInput.checked=false;
      const savedSecret=field.kind==='secret'&&field.configured;
      if(savedSecret)kind.input.disabled=true;
      function updateKind(){
        const secret=kind.input.value==='secret';
        value.type=secret?'password':kind.input.value==='url'?'url':'text';
        value.placeholder=secret?(savedSecret?tr('Saved securely · blank retains key','المفتاح محفوظ · اتركه فارغًا للاحتفاظ به'):tr('Enter secret, stored encrypted','أدخل المفتاح وسيُحفظ مشفرًا')):'';
        clear.hidden=!(secret&&savedSecret);
      }
      kind.input.addEventListener('change',updateKind);updateKind();
      const remove=button(tr('Remove field','حذف الحقل'),()=>row.remove(),'button ghost small');
      row.append(key.wrap,label.wrap,kind.wrap,required,valueWrap,clear,remove);
      rows.append(row);
      rowControls.push({element:row,collect:()=>({
        key:key.input.value.trim(),label:label.input.value.trim(),
        kind:kind.input.value,required:requiredInput.checked,
        value:value.value,clear:clearInput.checked
      })});
    }
    for(const field of (profile?.fields||[]))addField(field);
    if(templatePicker){
      templatePicker.addEventListener('change',async()=>{
        const example=providerExamples.find(p=>p.code===templatePicker.value);
        if(!example)return;
        const typed=name.input.value.trim()||slug.input.value.trim()||
          rowControls.some(r=>r.element.isConnected);
        if(typed){
          const approved=typeof window.confirmAction==='function'
            ? await window.confirmAction(tr('Replace the unsaved field draft with this example? Existing saved providers will not change.',
               'استبدال الحقول غير المحفوظة بهذا النموذج؟ لن تتغير الشركات المحفوظة.'))
            : false;
          if(!approved){templatePicker.value='custom';return;}
        }
        name.input.value=example.label;
        slug.input.value=example.slug;
        category.input.value=example.category;
        mode.input.value=example.mode;
        rows.replaceChildren();
        rowControls.length=0;
        for(const [key,label,kind] of example.fields){
          addField({key,label,kind,required:false,value:''});
        }
      });
    }
    const addActions=el('div','','dynamic-provider-presets');
    for(const [key,label,kind] of presets){
      addActions.append(button('+ '+label,()=>{
        if(rowControls.some(r=>r.element.isConnected&&r.collect().key===key))return;
        addField({key,label,kind,required:false});
      },'button ghost small'));
    }
    addActions.append(button(tr('+ Custom field','+ حقل آخر'),()=>addField(),'button ghost small'));
    form.append(addActions);
    const note=el('p',tr('Draft only: API credentials are encrypted and never shown again; this form does not enable checkout.',
      'مسودة إعدادات فقط: تُحفظ المفاتيح مشفّرة ولا تُعرض ثانيةً، ولا يُفعّل هذا النموذج التحصيل الآلي.'),'dynamic-provider-hint');
    const feedback=el('p','','dynamic-provider-feedback');
    const controls=el('div','','dynamic-provider-actions');
    const save=el('button',profile?tr('Save changes','حفظ التغييرات'):tr('Save encrypted settings','حفظ الإعدادات المشفّرة'),'button');
    save.type='submit';
    controls.append(save,button(tr('Cancel','إلغاء'),()=>area.close(),'button ghost small'));
    form.append(note,controls,feedback);area.append(form);
    document.body.append(area);
    area.addEventListener('close',()=>{
      area.querySelectorAll('input[type="password"]').forEach(input=>{input.value='';});
      area.remove();
    },{once:true});
    area.addEventListener('click',event=>{
      if(event.target===area)area.close();
    });
    area.showModal();
    (profile?name.input:templatePicker)?.focus();
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      const fields=rowControls.filter(r=>r.element.isConnected).map(r=>r.collect());
      if(!fields.length){feedback.textContent=tr('Add at least one field','أضف حقلًا واحدًا على الأقل');return;}
      const body={slug:slug.input.value.trim(),label:name.input.value.trim(),category:category.input.value,
        connection_mode:mode.input.value,environment:environment.input.value,fields};
      save.disabled=true;feedback.textContent=tr('Saving encrypted profile…','جارٍ حفظ الإعدادات المشفّرة…');
      try{
        const url='/api/admin/payment-gateways/profiles'+(profile?'/'+encodeURIComponent(profile.slug):'');
        await api(url,{method:profile?'PUT':'POST',body:JSON.stringify(body)});
        activeSlug=body.slug;
        area.close();
        await load();
      }catch(error){feedback.textContent=error.message;save.disabled=false;}
    });
  }
  window.loadAdminPaymentCatalogue=load;
  if(panel.classList.contains('active'))load().catch(()=>{});
})();
