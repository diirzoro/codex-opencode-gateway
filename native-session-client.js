/* Pi 1.x native wire adapter and existing-UI presentation, not an execution engine. */
(() => {
  let identity='',configuration=null,configurationPending=null,stream=null,streamId='';
  const rows=new Map(),snapshots=new Map(),statuses=new Map(),statusEvents=new Map(),statusReads=new Map();
  const permissionReplies=new Set(),submissionsInFlight=new Map(),sendGenerations=new Map();
  const histories=new Map(),pendingReads=new Map(),discoveryReads=new Map(),selections=new Map(),uncertain=new Map(),piLive=new Map();let epoch=0;
  const owner=()=>String(currentUser?.id||'');
  const label=(en,ar)=>typeof lang!=='undefined'&&lang==='ar'?ar:en;
  const active=()=>configuration?.enabled===true&&identity===owner();
  const current=(id,user)=>activeSession?.id===id&&owner()===user;
  async function ready(){
    const user=owner();if(!user)return false;
    if(identity!==user){clear();identity=user;}
    if(location.hostname==='test.opencode-gateway.codes') {
      // TEST Pi uses native RPC through the existing Nginx connection.
      // No Python feature switch governs provider/agent execution.
      configuration={enabled:true,mode:'pi-test',version:'native'};
    } else if(!configuration) {
      const generation=epoch;configurationPending??=api('/api/native-test/state');let value;
      try{value=await configurationPending;}catch(error){if(generation===epoch)configurationPending=null;throw error;}
      if(generation!==epoch||user!==owner())throw Error('Authenticated account changed');
      configuration=value;configurationPending=null;
      if(typeof value?.native_account_directory==='string')window.__nativeAccountDir=value.native_account_directory;
    }
    if(owner()!==user)throw Error('Authenticated account changed');
    document.getElementById('workspacePage')?.classList.toggle('native-mode',configuration.enabled===true);
    if(configuration.enabled)presentationStyle();
    return configuration.enabled;
  }
  function clear(){epoch++;for(const controller of submissionsInFlight.values())controller.abort();submissionsInFlight.clear();sendGenerations.clear();stream?.close();stream=null;streamId='';identity='';configuration=null;configurationPending=null;document.getElementById('workspacePage')?.classList.remove('native-mode');permissionReplies.clear();for(const map of [rows,snapshots,statuses,statusEvents,statusReads,histories,pendingReads,discoveryReads,selections,uncertain,piLive])map.clear();}
  function presentationStyle(){
    if(!document.head||document.getElementById('nativeConversationStyles'))return;
    const style=document.createElement('style');style.id='nativeConversationStyles';style.textContent=`
      :root #workspacePage.native-mode .reference-workspace #agentFeed>article{margin-bottom:12px;padding-block:4px 8px;min-height:36px}
      :root #workspacePage.native-mode #agentFeed .agent-response+.user-bubble{margin-top:12px}
      :root #workspacePage.native-mode #agentFeed :is(p,.agent-progress-note){margin-block:0 6px}
      :root #workspacePage.native-mode .message-content>:last-child{margin-bottom:0}
      :root #workspacePage.native-mode .message-rich{font-size:15px;line-height:1.8;letter-spacing:normal}
      :root #workspacePage.native-mode .message-rich :is(h2,h3,h4,h5,h6){line-height:1.45;margin-block:18px 8px;font-weight:650}
      :root #workspacePage.native-mode .message-rich :is(ul,ol){padding-inline-start:24px;margin-block:8px}
      :root #workspacePage.native-mode .message-rich blockquote{border-inline-start:3px solid var(--primary);padding-inline-start:12px;margin-inline:0;color:var(--muted)}
      :root #workspacePage.native-mode .message-rich hr{border:0;border-block-start:1px solid var(--line);margin-block:16px}
      :root #workspacePage.native-mode .message-rich li{margin-block:5px}
      :root #workspacePage.native-mode .message-rich .message-code-block{margin-block:12px;max-width:100%;overflow:hidden}
      :root #workspacePage.native-mode .message-rich pre{overflow:auto;white-space:pre;line-height:1.6}
      :root #workspacePage.native-mode .assistant-collapsed{max-height:360px;overflow:hidden;mask-image:linear-gradient(#000 85%,transparent)}
      :root #workspacePage.native-mode .assistant-fold-control{margin-block:6px}
      :root #workspacePage.native-mode .message-content{min-width:0;word-break:normal;overflow-wrap:anywhere}
      :root #workspacePage.native-mode :is(.native-activity,.native-permission-group,.chat-questions){min-width:0;max-width:100%;overflow-wrap:anywhere}
      :root #workspacePage.native-mode :is(.chat-approvals,.chat-questions){margin-block:8px}
      :root #workspacePage.native-mode :is(.chat-approvals,.chat-questions) .chat-approval{padding:10px 12px;margin-block:6px}
      :root #workspacePage.native-mode .native-permission-group h3{font-size:14px;margin:6px 0}
      :root #workspacePage.native-mode .native-permission-group ul{margin:4px 0;padding-inline-start:20px}
      :root #workspacePage.native-mode .native-permission-group li{unicode-bidi:plaintext;overflow-wrap:anywhere}
      :root #workspacePage.native-mode .chat-questions{width:min(100%,680px);margin-inline:auto;font-size:13px}
      :root #workspacePage.native-mode .chat-questions .chat-approval{max-height:min(360px,46dvh);overflow:auto;overscroll-behavior:contain;padding:8px 10px;scroll-padding-block:36px}
      :root #workspacePage.native-mode .chat-questions fieldset{margin-block:5px;padding:5px 7px;min-width:0}
      :root #workspacePage.native-mode .chat-questions :is(legend,.question-heading){font-size:13px;line-height:1.4}
      :root #workspacePage.native-mode .chat-questions fieldset>label{flex-direction:row;align-items:center;gap:6px;padding:5px 8px;margin-block:4px;text-align:start;font-size:13px;line-height:1.4;min-height:32px}
      :root #workspacePage.native-mode .chat-questions fieldset>label>input{width:16px;height:16px;min-height:16px;flex:0 0 16px;margin:0}
      :root #workspacePage.native-mode .chat-questions fieldset>label>small{flex-basis:100%;margin-inline-start:22px;font-size:11px;line-height:1.4}
      :root #workspacePage.native-mode .chat-questions input[type=text]{font-size:13px;padding:6px 9px;min-height:32px}
      :root #workspacePage.native-mode .chat-questions .chat-approval-actions{position:sticky;bottom:-8px;background:var(--panel);padding-block:5px;margin-top:4px;z-index:1}
      :root #workspacePage.native-mode .chat-questions .chat-approval-actions button{font-size:12px;padding:5px 8px;min-height:32px}
      :root #workspacePage.native-mode .chat-questions .chat-approval>strong{font-size:13px}
      :root #workspacePage.native-mode .native-activity{margin-top:4px;font-size:13px}
      :root #workspacePage.native-mode .native-activity>summary{cursor:pointer;padding-block:4px}
      :root #workspacePage.native-mode .native-activity .tool-execution{margin:4px 0}
      :root #workspacePage.native-mode .native-activity .tool-execution>summary{padding:7px 10px;unicode-bidi:plaintext}
      :root #workspacePage.native-mode .native-file-link{display:block;max-width:100%;font:inherit;text-align:start;white-space:normal;overflow-wrap:anywhere;color:var(--primary);background:none;border:0;padding:4px 0;cursor:pointer;text-decoration:underline}
      :root #workspacePage.native-mode .native-file-dialog{width:min(880px,92vw);max-height:85dvh}
      :root #workspacePage.native-mode .native-file-dialog pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:60dvh;overflow:auto;text-align:start}
      :root #workspacePage.native-mode .message-table-wrap{max-width:100%;overflow:auto;margin:8px 0;overscroll-behavior-inline:contain}
      :root #workspacePage.native-mode .message-table-wrap table{border-collapse:collapse;min-width:100%;font-size:14px}
      :root #workspacePage.native-mode .message-table-wrap :is(th,td){border:1px solid var(--line);padding:6px 9px;min-width:100px;max-width:360px;overflow-wrap:anywhere;text-align:start}
      :root #workspacePage.native-mode :is(summary,button,input):focus-visible{outline:2px solid var(--primary);outline-offset:3px}
      @media(max-width:600px){:root #workspacePage.native-mode .reference-workspace #agentFeed>article{padding-inline-start:40px}:root #workspacePage.native-mode .reference-workspace #agentFeed>.user-bubble{padding-inline-start:0;padding-inline-end:40px}:root #workspacePage.native-mode .message-avatar{width:28px;height:28px}}
    `;document.head.append(style);
  }
  const storageKey=(kind,id)=>'og-native-'+kind+':'+owner()+':'+id;
  // Pi is the sole persistent owner of session provider/model state and
  // installed commands. Browser selections are transient composer input only.
  function selection(id){return selections.get(id);}
  function select(id,value){
    if(!id)return;
    // Remove obsolete local preferences left by the old client adapter.
    try{localStorage.removeItem(storageKey('selection',id));}catch{}
    selections.set(id,value);
  }
  function remember(row){rows.set(row.id,row);return row;}
  async function context(id){
    if(rows.has(id))return rows.get(id);
    const workspace=activeWorkspace?.id;
    if(!workspace)throw Error('Select the Project before opening its Native session');
    const list=await localProjectSessionRows(workspace);
    const selected=list.find(row=>row.id===id);
    if(selected)return selected;
    throw Error(label('No registered Native session is available for this Project.',
      'لا توجد جلسة Native مسجلة لهذا المشروع.'));
  }
  async function localProjectContext(workspace){
    // Platform returns ownership and directory metadata; no Python Native calls.
    const info=await api('/api/workspaces/'+encodeURIComponent(workspace));
    if(!info?.project_id||!info?.native_directory)
      throw Error('The owned Native workspace directory is unavailable');
    const [association,project]=await Promise.all([
      api('/api/projects/'+encodeURIComponent(info.project_id)+'/native-binding'),
      api('/api/projects/'+encodeURIComponent(info.project_id))
    ]);
    return {projectId:info.project_id,name:project.name,root:info.native_directory,
      binding:association?.binding||null};
  }
  function localProjectRow(workspace,context,live){
    return remember({id:context.projectId,workspace_id:workspace,project_id:context.projectId,
      runtime_id:live.id,title:context.name||live.title||'Project',
      status:'idle',lifecycle:'active',native:true,
      native_directory:context.root,file_base:'file://'+context.root.replace(/\\\\/g,'/')+'/' });
  }
  async function localProjectSessionRows(workspace){
    const ctx=await localProjectContext(workspace);
    if(!ctx.binding)return [];
    if(ctx.binding.workspace_id!==workspace)return [];
    // TEST engine conversion: replace one old ses_* Pi binding with the
    // unique pi_* session belonging to this same owned Project. No duplicate.
    if(ctx.binding.native_session_id.startsWith('ses_')){
      const available=await window.nativeDirectTest.direct('session',{directory:ctx.root});
      const pi=Array.isArray(available)?available.filter(x=>x?.id?.startsWith('pi_')&&x.directory===ctx.root):[];
      if(pi.length===1){
        const changed=await api('/api/projects/'+encodeURIComponent(ctx.projectId)+'/native-binding',{
          method:'POST',body:JSON.stringify({workspace_id:workspace,
            native_session_id:pi[0].id,replace_legacy_opencode:true})
        });
        ctx.binding={...ctx.binding,native_session_id:changed.native_session_id};
      }
    }
    const live=await window.nativeDirectTest.direct('session/'+encodeURIComponent(ctx.binding.native_session_id),
      {directory:ctx.root});
    if(!live?.id||live.id!==ctx.binding.native_session_id||live.directory!==ctx.root)
      throw Error(label('Project session needs explicit recovery; no replacement was created.',
        'جلسة المشروع تحتاج إلى استعادة مقصودة؛ لم تُنشأ جلسة بديلة.'));
    // Project is the only user-facing conversation title. Synchronize through
    // Pi Native itself; Python only owns the administrative Project name.
    let named=live;
    if(ctx.name&&live.title!==ctx.name){
      named=await window.nativeDirectTest.direct(
        'session/'+encodeURIComponent(live.id),
        {method:'PATCH',directory:ctx.root,value:{title:ctx.name}});
      if(named?.id!==live.id)
        throw Error('Pi did not confirm the Project conversation title');
    }
    return [localProjectRow(workspace,ctx,named)];
  }
  async function localCreateProjectSession(workspace,options={}){
    const ctx=await localProjectContext(workspace);
    if(ctx.binding){
      if(ctx.binding.workspace_id!==workspace)
        throw Error('This Project already owns a Native session in another Workspace');
      const list=await localProjectSessionRows(workspace);
      return list[0];
    }
    // A previous TEST conversation may predate the Platform binding table.
    // If its directory uniquely identifies one existing Native session, reuse it
    // and persist the binding instead of starting another conversation.
    const existing=await window.nativeDirectTest.direct('session',{directory:ctx.root});
    if(!Array.isArray(existing))throw Error('Native session inventory is unavailable');
    const candidates=existing.filter(row=>row?.id&&row.directory===ctx.root);
    if(candidates.length){
      const named=candidates.filter(row=>row.title===ctx.name);
      const selected=candidates.length===1?candidates[0]:named.length===1?named[0]:null;
      if(!selected)
        throw Error(label('Several conversations exist in this Project directory. Select the correct Native session before binding; no new session was created.',
          'يوجد أكثر من محادثة في مجلد المشروع. يجب تحديد الجلسة الصحيحة قبل الربط؛ لم تُنشأ جلسة جديدة.'));
      try{
        await api('/api/projects/'+encodeURIComponent(ctx.projectId)+'/native-binding',{
          method:'POST',body:JSON.stringify({workspace_id:workspace,native_session_id:selected.id})
        });
      }catch(error){
        // Concurrent tabs may have bound the same project first.
        const current=await localProjectContext(workspace);
        if(current.binding?.workspace_id===workspace&&current.binding.native_session_id===selected.id)
          return localProjectRow(workspace,current,selected);
        throw error;
      }
      return localProjectRow(workspace,ctx,selected);
    }
    const data=JSON.parse(options.body||'{}');
    const live=await window.nativeDirectTest.direct('session',{
      method:'POST',directory:ctx.root,
      value:{title:ctx.name||data.title||'Project'}
    });
    if(!live?.id||live.directory!==ctx.root)
      throw Error('Native returned an invalid Project session');
    try{
      await api('/api/projects/'+encodeURIComponent(ctx.projectId)+'/native-binding',{
        method:'POST',body:JSON.stringify({workspace_id:workspace,native_session_id:live.id})
      });
    }catch(error){
      throw Error('Native session was created but its Project binding was not confirmed. '+
        'Do not retry creation; recover the existing session. '+error.message);
    }
    return localProjectRow(workspace,ctx,live);
  }
  // Native executes and streams directly through the TEST Nginx endpoint.
  // Workspace session metadata remains in the existing application DB;
  // no Python code processes the prompt or response body.
  function nativeRoot(workspace){
    // Never silently fall back to the generic Pi directory when a project
    // session is missing. Pi must run only in this selected project's root.
    if(!workspace||!activeWorkspace||
       String(workspace)!==String(activeWorkspace.id))
      throw Error(label('Choose a project before using Pi.','اختر مشروعًا قبل تشغيل Pi.'));
    const record=[...rows.values()].find(row=>
      String(row.workspace_id)===String(workspace)&&
      String(row.project_id)===String(activeWorkspace.project_id));
    if(typeof record?.native_directory!=='string'||!record.native_directory)
      throw Error(label('Project root has not been confirmed. Open its conversation first.',
        'لم يتأكد مجلد المشروع. افتح محادثة المشروع أولًا.'));
    return record.native_directory;
  }
  const url=(workspace,path)=>window.nativeDirectTest.url(path,nativeRoot(workspace));
  async function native(workspace,path,body,{signal,timeout=30000}={}){
    // No Python or legacy /native-session fallback. Native is the only engine.
    if(!window.nativeDirectTest?.active?.())throw Error('Pi Native is unavailable');
    const controller=new AbortController(),cancel=()=>controller.abort();
    if(signal?.aborted)controller.abort();
    else signal?.addEventListener('abort',cancel,{once:true});
    const timer=setTimeout(cancel,timeout);
    try{
      const generation=epoch,user=owner(),directory=nativeRoot(workspace);
      const read=()=>window.nativeDirectTest.direct(path,{
        method:body===undefined?'GET':'POST',value:body,
        directory,signal:controller.signal
      });
      try{return await read();}
      catch(error){
        // Refresh only authenticated, read-only calls. Never replay a prompt,
        // approval, cancellation or other mutation after an ambiguous failure.
        if(body!==undefined||error.status!==401||controller.signal.aborted||
           epoch!==generation||owner()!==user)throw error;
        await window.nativeDirectTest.ensureSession({force:true});
        if(controller.signal.aborted||epoch!==generation||owner()!==user||
           nativeRoot(workspace)!==directory)throw error;
        return await read();
      }
    }finally{clearTimeout(timer);signal?.removeEventListener('abort',cancel);}
  }
  async function sessionRequest(id,suffix,body){const row=await context(id);return native(row.workspace_id,'session/'+encodeURIComponent(row.runtime_id)+(suffix?'/'+suffix:''),body);}
  async function coalesce(key,read){
    if(pendingReads.has(key))return pendingReads.get(key);
    const generation=epoch,user=owner(),promise=(async()=>{const value=await read();if(generation!==epoch||owner()!==user)throw Error('Authenticated account changed');return value;})();
    pendingReads.set(key,promise);try{return await promise;}finally{if(pendingReads.get(key)===promise)pendingReads.delete(key);}
  }
  function reduce(messages,e){
    const p=e.properties||{};
    if(e.type==='message.updated'&&p.info?.id){const old=messages.find(m=>m.info.id===p.info.id);if(old)old.info=p.info;else messages.push({info:p.info,parts:[]});return true;}
    if(e.type==='message.removed'){const at=messages.findIndex(m=>m.info.id===p.messageID);if(at>=0)messages.splice(at,1);return true;}
    if(e.type==='message.part.updated'&&p.part){const m=messages.find(m=>m.info.id===p.part.messageID);if(!m)return false;const at=m.parts.findIndex(v=>v.id===p.part.id);if(at>=0)m.parts[at]=p.part;else m.parts.push(p.part);return true;}
    if(e.type==='message.part.removed'){const m=messages.find(m=>m.info.id===p.messageID);if(m)m.parts=m.parts.filter(v=>v.id!==p.partID);return true;}
    if(e.type==='message.part.delta'){const m=messages.find(m=>m.info.id===p.messageID),part=m?.parts.find(v=>v.id===p.partID);if(!part||!['text','reasoning'].includes(part.type)||p.field!=='text'||typeof p.delta!=='string')return false;part.text=(part.text||'')+p.delta;return true;}
    return false;
  }
  function reconcile(id,messages){
    const last=messages.findLast(m=>m.info.role==='user'&&m.info.model)?.info;
    if(last&&!selection(id))select(id,{providerID:last.model.providerID,modelID:last.model.modelID,agent:last.agent,variant:last.model.variant});
    let pending=uncertain.get(id);try{pending??=JSON.parse(sessionStorage.getItem(storageKey('uncertain',id))||'null');}catch{}
    if(pending){if(messages.some(m=>m.info.id===(pending.messageID||pending))){if(typeof pending==='object'){pending.accepted=true;}uncertain.delete(id);try{sessionStorage.removeItem(storageKey('uncertain',id));}catch{}}else uncertain.set(id,pending);}
  }
  async function history(id,force=false){
    if(pendingReads.has('history:'+id))return pendingReads.get('history:'+id);
    if(!force&&histories.has(id))return histories.get(id).messages;
    return coalesce('history:'+id,async()=>{const generation=epoch,previous=histories.get(id),state=previous||{messages:[],journal:null};
      state.journal=[];histories.set(id,state);
      try{const messages=await sessionRequest(id,'message');if(!Array.isArray(messages))throw Error('Invalid native message snapshot');if(generation!==epoch)return [];const journal=state.journal;state.messages=messages;for(const event of journal)reduce(state.messages,event);reconcile(id,state.messages);return state.messages;}
      catch(error){if(!previous&&epoch===generation)histories.delete(id);throw error;}finally{state.journal=null;}
    });
  }
  async function freshHistory(id){
    // A snapshot already in flight may predate the failed submission. Joining
    // it is not a receipt check. Drain it, then read once; never resend a prompt.
    const generation=epoch,user=owner(),pending=pendingReads.get('history:'+id);
    if(pending){try{await pending;}catch{} }
    if(generation!==epoch||owner()!==user)throw Error('Authenticated account changed');
    return history(id,true);
  }
  async function requests(kind,id){if(!id)return [];const row=await context(id),data=await coalesce('requests:'+kind+':'+row.workspace_id,()=>native(row.workspace_id,kind));if(!Array.isArray(data))throw Error('Invalid native request list');return data.filter(x=>x.sessionID===row.runtime_id).map(x=>kind==='question'?{...x,questions:x.questions.map(q=>({...q,custom:q.custom!==false}))}:x);}
  function relativeFile(value,row){
    if(typeof value!=='string'||!value||value.length>1000||/[\x00-\x1f\x7f\\]/.test(value)||!row?.file_base)return null;
    let root;try{root=decodeURIComponent(new URL(row.file_base).pathname);}catch{return null;}
    let path=value;if(path.startsWith('file:')){try{const uri=new URL(path);if(uri.host||uri.search||uri.hash)return null;path=decodeURIComponent(uri.pathname);}catch{return null;}}
    if(path.startsWith('/')){if(!path.startsWith(root))return null;path=path.slice(root.length);}
    else if(path.startsWith(root.slice(1)))path=path.slice(root.length-1);
    const parts=path.replace(/^\.\//,'').split('/');
    if(parts.some(p=>!p||p==='.'||p==='..'||p.startsWith('.env')||['.git','.ssh','.opencode','.aws','.config','auth.json','credentials.json','opencode.json','opencode.jsonc'].includes(p)||/\.(pem|key)$/i.test(p))||/^[A-Za-z]:/.test(path))return null;
    return parts.join('/');
  }
  function toolError(state){
    const raw=(typeof state.error==='string'?state.error:[state.error?.code,state.error?.name,state.error?.message].filter(v=>typeof v==='string').join(' ')).slice(0,2000).toLowerCase();
    for(const [kind,pattern] of [['storage_limit',/enospc|edquot|disk quota exceeded|no space left/],['approval_rejected',/user rejected|permissionrejected/],['permission_denied',/eacces|eperm|access denied|permission denied|prevents you/],['file_not_found',/enoent|file not found|does not exist|no such file/],['command_not_found',/enoexec|command not found/],['interrupted',/abort|cancel|interrupt/],['timeout',/timed out|timeout/],['invalid_arguments',/invalid.*(?:input|arguments)|validationerror|zoderror/],['tool_unavailable',/tool_unavailable|unavailable tool|tool not found|tool is disabled/],['network_unavailable',/econnrefused|enotfound|network is unreachable/]])if(pattern.test(raw))return kind;
    return 'tool_failed';
  }
  function toolActivity(part,row){
    const state=part.state||{},input=state.input||{},metadata=state.metadata||{},files=[];
    const add=(value,operation)=>{const path=relativeFile(value,row);if(path&&!files.some(f=>f.path===path&&f.operation===operation))files.push({path,operation});};
    if(['read','edit','write','delete','multiedit'].includes(part.tool))add(input.filePath||input.path,part.tool==='read'?'inspected':part.tool==='delete'?'deleted':'changed');
    if(part.tool==='apply_patch'&&Array.isArray(metadata.files))for(const file of metadata.files.slice(0,50)){const operation={add:'created',update:'changed',delete:'deleted',move:'moved'}[file?.type];if(operation){add(file.relativePath||file.filePath,operation);if(file.movePath)add(file.movePath,'moved');}}
    const status=['pending','running','completed','error'].includes(state.status)?state.status:'pending';
    const result={native:true,workspace_id:row?.workspace_id,id:part.callID,tool:part.tool,status,stage:'tool_activity',files};
    if(['completed','error'].includes(status)&&Number.isFinite(state.time?.start)&&Number.isFinite(state.time?.end)&&state.time.end>=state.time.start)result.duration_ms=state.time.end-state.time.start;
    if(status==='error')result.error_kind=toolError(state);
    // Native output, diff, preview, title and arbitrary metadata can contain
    // credentials/file contents. Only these bounded numeric facts are displayed.
    for(const key of ['matches','count'])if(Number.isInteger(metadata[key])&&metadata[key]>=0)result[key]=metadata[key];
    return result;
  }
  // Display Pi's existing checkbox plan in the existing Todo panel.
  // This does not implement a second task engine or mark execution complete.
  function piTasks(messages){
    if(!Array.isArray(messages))return {supported:false,items:[]};
    for(let i=messages.length-1;i>=0;i--){
      const m=messages[i];
      if(m?.info?.role!=="assistant")continue;
      const text=(m.parts||[]).filter(p=>p?.type==="text")
        .map(p=>p.text||"").join("\n");
      if(!text||!/(?:todo|to-do|task list|checklist|قائمة المهام|قائمة أعمال|المهام)/i.test(text))continue;
      const items=[];
      for(const line of text.split("\n")){
        const match=line.match(/^\s*(?:[-*•]|\d+[.)])\s+\[([ xX])\]\s+(.{1,220})\s*$/);
        if(match)items.push({content:match[2].trim(),
          status:/[xX]/.test(match[1])?"completed":"pending"});
        if(items.length>=32)break;
      }
      if(items.length)return {supported:true,source:"pi-message",items};
    }
    return {supported:false,items:[]};
  }
  function orderedMessages(messages){
    // The event stream and the history snapshot may deliver children before
    // their parent. Sort by creation time and enforce known parent edges.
    const ordered=messages.map((m,index)=>({m,index})).sort((a,b)=>{
      const x=a.m.info?.time?.created,y=b.m.info?.time?.created;
      return Number.isFinite(x)&&Number.isFinite(y)&&x!==y?x-y:a.index-b.index;
    }).map(x=>x.m);
    const byId=new Map(ordered.map(m=>[m.info?.id,m])), emitted=new Set(), visiting=new Set(), result=[];
    function visit(m){
      const id=m.info?.id;if(emitted.has(m)||visiting.has(m))return;
      visiting.add(m);
      const parent=m.info?.role==='assistant'&&byId.get(m.info?.parentID);
      if(parent?.info?.role==='user'&&parent.info.id!==id)visit(parent);
      visiting.delete(m);emitted.add(m);result.push(m);
    }
    for(const m of ordered)visit(m);
    return result;
  }
  const legacyPreviewPolicy='Gateway preview policy: use HTML for simple static projects, or Vite-compatible React for built frontends; approved Node/PostgreSQL profile for dynamic apps. Declare dependencies in package.json with one matching lockfile. All non-HTML builds run in GitHub Actions, never install or build on VPS. Prefer bundled local assets, relative URLs and local /api endpoints. External runtime network and privileged commands are unavailable. Do not bypass sandbox or approval. A missing runtime package requires administrator approval.\n\n';
  function visibleUserPrompt(text){
    return text.startsWith(legacyPreviewPolicy)?text.slice(legacyPreviewPolicy.length):text;
  }
  function display(messages,row){
    if(!Array.isArray(messages))throw Error('Invalid native message snapshot');
    return orderedMessages(messages).map(m=>{
      // Preserve Pi text verbatim. Tool activity is sourced exclusively
      // from native tool parts, never guessed from or appended to chat text.
      const parts=Array.isArray(m.parts)?m.parts:[];
      const tools=new Map();for(const p of parts)if(p.type==='tool'&&p.callID)tools.set(p.callID,p);
      const activity=[...tools.values()].map(p=>toolActivity(p,row));
      // Native expands attachments into synthetic user text (read arguments and
      // file contents). Keep it available to Native, never in the user's bubble.
      // Use the original flag, not text/regex heuristics that could erase a prompt.
      const actualText=parts.filter(p=>p.type==='text'&&!p.ignored&&!(m.info.role==='user'&&p.synthetic===true)).map(p=>p.text||'').join('');
      const failureText=m.info?.error?window.nativeDirectTest?.classifyError(m.info.error)?.message||'':'';
      return {id:m.info.id,role:m.info.role,text:m.info.role==='user'?visibleUserPrompt(actualText||failureText):(actualText||failureText),activity,
        ...(m.info.error?{state:m.info.error.name==='MessageAbortedError'?'cancelled':'failed'}:{}),attachments:parts.filter(p=>p.type==='file').map(p=>({name:typeof p.filename==='string'?p.filename.split(/[\\/]/).at(-1)||'Attachment':'Attachment',mime:p.mime}))};
    });
  }
  async function route(path,options){
    if(!active())return null;
    const method=options.method||'GET';let match=path.match(/^\/api\/workspaces\/([^/]+)\/sessions(?:\?.*)?$/);
    if(match){
      const result=method==='POST'
        ?await localCreateProjectSession(match[1],options)
        :await localProjectSessionRows(match[1]);
      if(Array.isArray(result))result.forEach(remember);else remember(result);
      return {value:result};
    }
    if(/^\/api\/sessions(?:\?.*)?$/.test(path)&&method==='GET'){
      const unavailable=[];
      // TEST: a user explicitly opens a project before asking Pi for
      // its conversations. Do not let Native enumerate every account project.
      const workspaces=activeWorkspace?.id?[{id:activeWorkspace.id}]:[];
      const lists=await Promise.all(workspaces.map(async w=>{
        try{return await localProjectSessionRows(w.id);}
        catch(error){
          if([409,410].includes(error.status)){
            unavailable.push({workspace_id:w.id,status:error.status,reason:error.message});
            return [];
          }
          throw error;
        }
      }));
      const value=lists.flat();value.forEach(remember);
      if(unavailable.length){
        const status=document.getElementById('runtimeStatus');
        if(status)status.textContent=label('Some conversations could not be loaded; workspace access needs review.','تعذر تحميل بعض المحادثات؛ يجب مراجعة إمكانية الوصول إلى مساحات العمل.')+' ('+unavailable.length+')';
        window.dispatchEvent(new CustomEvent('native-session-list-warning',{detail:{unavailable}}));
      }
      return {value};
    }
    match=path.match(/^\/api\/sessions\/([0-9a-f-]+)(?:\/(.*?))?(?:\?.*)?$/);if(!match)return null;
    const id=match[1],tail=match[2]||'',row=await context(id),user=owner();
    if(!tail&&method==='PATCH'){
      if(!window.nativeDirectTest?.active?.())throw Error('Pi Native is unavailable');
      const payload=JSON.parse(options.body||'{}');
      const projectId=row.project_id||row.id;
      if(typeof payload.title!=='string'||!payload.title.trim())throw Error('Project name is required');
      const result=await api('/api/projects/'+encodeURIComponent(projectId),{
        method:'PATCH',body:JSON.stringify({name:payload.title.trim()})
      });
      const named=await window.nativeDirectTest.direct(
        'session/'+encodeURIComponent(row.runtime_id),
        {method:'PATCH',directory:nativeRoot(row.workspace_id),value:{title:result.name||payload.title.trim()}});
      if(named?.id!==row.runtime_id)throw Error('Native Project title update was not confirmed');
      const value=remember({...row,title:result.name||payload.title.trim()});
      return {value};
    }
    if((!tail&&method==='DELETE')||['close','archive','restore','reopen'].includes(tail)){
      throw Error(label('Project conversations have no separate deletion or archive. Use Project actions.',
        'لا توجد إدارة منفصلة لحذف أو أرشفة المحادثة. استخدم إجراءات المشروع.'));
    }
    if(!tail||tail==='open'){
      const fresh=tail==='open'
        ?row
        :rows.get(id);
      return {value:{...fresh,status:statuses.get(id)||'idle',execution_status:statuses.get(id)||'idle'}};
    }
    if(tail==='messages'&&method==='GET')return {value:display(await history(id),row)};
    // Optional OpenCode compatibility routes are not native Pi session
    // operations. Do not call them and produce 501 on every workspace open.
    // Workspace git/status remains the authoritative file-change source.
    if(tail==='todos'){
      const nativeTasks=await sessionRequest(id,'todos');
      return {value:nativeTasks?.supported?nativeTasks:piTasks(await history(id))};
    }
    if(tail==='diff')return {value:[]};
    if(tail==='queue'&&method==='GET')
      return {value:await sessionRequest(id,'queue')};
    if(tail==='reset-context'&&method==='POST')
      return {value:await resetContext(id)};
    if(tail==='stop')return {value:await forceStop(id)};
    if(tail==='questions')return {value:{requests:await requests('question',id)}};
    if(tail==='permissions')return {value:await requests('permission',id)};
    const reply=tail.match(/^(questions|permissions)\/([^/]+)$/);
    if(reply&&method==='POST'){
      const body=JSON.parse(options.body),kind=reply[1]==='questions'?'question':'permission';
      const operation=kind==='question'&&body.reject?'reject':'reply';
      const data=kind==='question'?(body.reject?{}:{answers:body.answers}):{reply:body.reply};
      const value=await native(row.workspace_id,kind+'/'+encodeURIComponent(reply[2])+'/'+operation,data);
      if(user!==owner())throw Error('Authenticated account changed');return {value};
    }
    if(tail==='queue'||tail.startsWith('submissions/'))throw Error('This native version has no Gateway queue or submission receipt. Check native history before resending.');
    throw Error('This history action is not migrated to native TEST yet; conversation data was preserved.');
  }
  async function synchronizeStatus(row,id,valid=()=>true){
    const generation=epoch,user=owner(),seen=statusEvents.get(id)||0,sequence=(statusReads.get(id)||0)+1;
    statusReads.set(id,sequence);
    const live=await coalesce('status:'+row.workspace_id,()=>native(row.workspace_id,'session/status'));
    if(!live||typeof live!=='object'||Array.isArray(live))throw Error('Invalid native session status');
    if(epoch!==generation||owner()!==user||statusReads.get(id)!==sequence||(statusEvents.get(id)||0)!==seen||!valid())return;
    const entry=live[row.runtime_id];
    if(entry?.provider_error&&entry.type==='idle'){presentProviderFailure(id,entry.provider_error);return;}
    const state=entry?.type&&entry.type!=='idle'?'submitted':statuses.get(id)==='failed'?'failed':'idle';
    statuses.set(id,state);
    if(current(id,user))activeSession.execution_status=state;
    window.dispatchEvent(new CustomEvent('workspace-native-execution-changed',{
      detail:{sessionId:id,state}
    }));
  }
  function presentProviderFailure(id,kind){
    const readable=window.nativeDirectTest?.classifyError({kind})?.message||label("Provider request failed.","فشل الطلب لدى المزوّد.");
    statuses.set(id,"failed");statusEvents.set(id,(statusEvents.get(id)||0)+1);
    if(current(id,owner())){
      const status=document.getElementById("submissionStatus");
      const changed=status?.dataset.piProviderError!==kind;
      if(status){status.dataset.piProviderError=kind;status.textContent=readable;}
      const line=document.getElementById("runtimeStatus");if(line)line.textContent=readable;
      activeSession.execution_status="failed";
      if(changed)toast(readable);
      window.dispatchEvent(new CustomEvent("workspace-native-execution-changed",{detail:{sessionId:id,state:"failed"}}));
    }
  }
  function piReply(id,fragment,final=false){
    if(!current(id,owner())||typeof fragment!=="string")return;
    const feed=document.getElementById("agentFeed");if(!feed)return;
    let view=piLive.get(id);
    if(!view){
      const node=document.createElement("article");node.className="agent-response pi-native-stream";node.dir="auto";
      const avatar=document.createElement("span");avatar.className="message-avatar";avatar.textContent="Pi";
      const content=document.createElement("div");content.className="message-content";content.style.whiteSpace="pre-wrap";
      const actions=document.createElement("div");actions.className="feed-actions";
      const copy=feedAction("copy","");copy.onclick=()=>{const value=visiblePiStreamText(view.text);const rendered=document.createElement("div");renderAgentText(rendered,value,"pi-copy-"+id);return copyFormattedResponse(value,rendered);};
      actions.append(copy);node.append(avatar,content,actions);view={node,content,text:"",frame:0};piLive.set(id,view);
    }
    view.text=final?fragment:view.text+fragment;
    if(!view.node.isConnected)feed.append(view.node);
    if(!view.frame)view.frame=setTimeout(()=>{
      view.frame=0;if(piLive.get(id)!==view)return;
      // Use the same safe DOM-based Markdown renderer as persisted replies.
      // Limit full re-render frequency so token bursts do not thrash tables.
      const value=visiblePiStreamText(view.text);
      if(typeof renderAgentText==='function')renderAgentText(view.content,value,'pi-stream-'+id);
      else view.content.textContent=value;
      if(feed.workspaceFollow?.following)feed.scrollTop=feed.scrollHeight;
    },100);
  }
  function clearPiReply(id){
    const view=piLive.get(id);if(!view)return;piLive.delete(id);
    if(view.frame)clearTimeout(view.frame);view.node.remove();
  }
  async function start({force=false}={}){
    stop();const id=activeSession?.id,user=owner(),generation=epoch;if(!id)return;
    const row=await context(id);if(!current(id,user)||epoch!==generation)return;
    await window.nativeDirectTest.ensureSession({force});
    if(!current(id,user)||epoch!==generation)return;
    const source=new EventSource(url(row.workspace_id,'event'));stream=source;streamId=id;let timer,fileTimer,pending=false,lastMessageRead=0,opened=false,needsSnapshot=false;const eventIDs=new Set(),changedTools=new Set(),liveTools=new Map();
    let began=null,lastActivity=null,stageBegan=null,firstTextAt=null,stage='',disconnected=false,observedRunStart=false;
    const seconds = (end, start) => Math.max(0, Math.floor((end-start)/1000))+'s';
    const receiptWaiting=label('Pi received the request; awaiting provider response.',
      'استلم Pi الطلب؛ جارٍ انتظار رد المزوّد.');
    function clearWaitingReceipt(){
      const status=document.getElementById('submissionStatus');
      if(status?.textContent===receiptWaiting)status.textContent='';
    }
    function updateActivity(){
      if(stream!==source||!current(id,user))return;
      const line=document.getElementById('piLiveActivity');if(!line)return;
      if(began===null){line.hidden=true;line.textContent='';return;}
      const now=performance.now();
      const currentStage=disconnected?label('Connection interrupted; reconnecting','انقطع الاتصال؛ جارٍ إعادة الربط'):stage;
      const firstText=!observedRunStart||firstTextAt===null?'':' · '+label('First text after','وصل أول نص بعد')+' '+seconds(firstTextAt,began);
      const runLabel=observedRunStart?label('Total run','إجمالي التشغيل'):label('Observed time','من بدء المتابعة');
      line.hidden=false;
      line.textContent=currentStage+' · '+label('Current stage','المرحلة الحالية')+': '+seconds(now,stageBegan)
        +' · '+runLabel+': '+seconds(now,began)+firstText
        +' · '+label('Last activity','آخر نشاط')+': '+seconds(now,lastActivity)
        +(now-lastActivity>=30000?' · '+label('No recent event; execution not confirmed','لا أحداث حديثة؛ استمرار التنفيذ غير مؤكد'):'');
    }
    function markActivity(value,{text=false}={}){
      const now=performance.now();
      if(began===null)began=now;
      if(value!==stage||stageBegan===null)stageBegan=now;
      if(text&&firstTextAt===null)firstTextAt=now;
      lastActivity=now;stage=value;updateActivity();
    }
    function clearActivity(){
      began=lastActivity=stageBegan=firstTextAt=null;
      stage='';observedRunStart=false;
      liveTools.clear();
      updateActivity();
    }
    const activityTimer=setInterval(updateActivity,1000);
    function filesChanged(){clearTimeout(fileTimer);fileTimer=setTimeout(()=>{if(stream===source&&current(id,user))window.refreshNativeFiles?.({workspaceId:row.workspace_id,owner:user});},400);}
    // Coalesce token/part bursts into bounded snapshots. The native SSE
    // transport stays immediate; only expensive full-history reads are paced.
    const MESSAGE_REFRESH_MS=50;
    let dirty={messages:false,status:false,controls:false,todos:false};
    async function flush(){
      timer=null;if(pending||stream!==source||!current(id,user))return;
      const work=dirty;dirty={messages:false,status:false,controls:false,todos:false};pending=true;
      try{
        // Native SSE text must render before slow history/status requests.
        if(work.messages){
          const needsNativeRead=needsSnapshot;needsSnapshot=false;
          await refreshMessages();lastMessageRead=Date.now();
          if(needsNativeRead)void history(id,true).then(()=>{
            if(stream===source&&current(id,user))return refreshMessages();
          }).catch(error=>{if(stream===source&&current(id,user))$('#runtimeStatus').textContent=error.message;});
        }
        if(work.status)void Promise.resolve().then(()=>window.refreshWorkspaceSessionStatus?.()).catch(error=>{if(stream===source&&current(id,user))$('#runtimeStatus').textContent=error.message;});
        if(work.controls)void Promise.resolve().then(()=>refreshPermissions()).catch(error=>{if(stream===source&&current(id,user))$('#runtimeStatus').textContent=error.message;});
        if(work.todos)void Promise.resolve().then(()=>window.refreshWorkspaceTodos?.(true)).catch(error=>{if(stream===source&&current(id,user))$('#runtimeStatus').textContent=error.message;});
      }catch(error){if(current(id,user)&&stream===source)$('#runtimeStatus').textContent=error.message;}
      finally{pending=false;if(stream===source&&current(id,user)&&Object.values(dirty).some(Boolean))schedule();}
    }
    function schedule(){
      if(pending||timer)return;
      const delay=dirty.messages?Math.max(0,MESSAGE_REFRESH_MS-(Date.now()-lastMessageRead)):80;
      timer=setTimeout(flush,delay);
    }
    const credentialAlerts=new Set();
    source.onmessage=event=>{
      if(stream!==source||!current(id,user))return;
      let e;try{e=JSON.parse(event.data);}catch{return;}
      if(e.id){if(eventIDs.has(e.id))return;eventIDs.add(e.id);if(eventIDs.size>2000)eventIDs.delete(eventIDs.values().next().value);}
      if(e.type==='models-dev.refreshed'||e.type==='catalog.updated'){
        snapshots.clear();window.workspaceRuntime?.clear();
        window.refreshWorkspaceChoices?.('',true).catch(error=>{if(current(id,user))$('#runtimeStatus').textContent=error.message;});
        return;
      }
      const p=e.properties||{};
      if(e.type==="pi.ui_question"||e.type==="pi.ui_question_closed"){
        if(began!==null){
          clearWaitingReceipt();
          markActivity(e.type==="pi.ui_question"
            ?label("Waiting for your answer","بانتظار إجابتك")
            :label("Resuming after your answer","جارٍ متابعة الطلب بعد الإجابة"));
        }
        void window.refreshWorkspaceQuestions?.();
        return;
      }
      if(e.type==="pi.queue_updated"||e.type==="pi.agent_settled")
        void window.refreshWorkspaceQueue?.();
      if(e.type==="pi.ui_notice"){
        if(typeof p.text==="string"&&p.text)toast(p.text.slice(0,300));
        return;
      }
      if(e.type==="pi.message_start"&&p.message?.role==="user"){
        // Native SDK history uses its own stable IDs. Pull a snapshot at
        // user-message start, not only after the assistant finishes.
        void freshHistory(id).then(()=>{
          if(stream===source&&current(id,user))return refreshMessages();
        }).catch(()=>{});
        return;
      }
      if(e.type==="pi.message_update"){
        const part=p.assistantMessageEvent;
        if(["thinking_start","thinking_delta","thinking_end"].includes(part?.type)){
          clearWaitingReceipt();
          markActivity(part.type==="thinking_end"?label("Model finished an analysis phase","أنهى النموذج مرحلة تحليل"):label("Model is analyzing","النموذج يحلل الطلب"));
          return;
        }
        const fragment=part?.type==="text_delta"?part.delta:part?.type==="text_end"?part.content:null;
        if(typeof fragment==="string"&&fragment){
          clearWaitingReceipt();
          markActivity(label("Receiving model reply","جارٍ استلام رد النموذج"),
            {text:Boolean(fragment.trim())});
          piReply(id,fragment,part.type==="text_end");
        }
        return;
      }
      if(e.type==="pi.budget_usage"&&activeSession?.id===id){
        const status=document.getElementById("submissionStatus");
        if(status&&!status.dataset.piProviderError){
          const stage=p.mode==="analysis"?label("Analysis","التحليل"):label("Execution","التنفيذ");
          const tokens=p.tokens&&Number.isFinite(p.tokens.input)&&Number.isFinite(p.tokens.output)?
            label("Input","إدخال")+": "+p.tokens.input+" · "+
            label("Output","إخراج")+": "+p.tokens.output:
            label("Token usage not reported","لم يبلغ Pi عن استخدام التوكنات");
          const cost=Number.isFinite(p.costUSD)?
            " · "+label("Model cost","تكلفة النموذج")+": $"+p.costUSD.toFixed(6):
            " · "+label("Actual model cost not reported","لم تُبلّغ تكلفة النموذج الفعلية");
          status.textContent=stage+" · "+tokens+cost+" · "+label(
            "Provider balance not available; Gateway subscription is separate.",
            "رصيد المزوّد غير متاح؛ اشتراك Gateway منفصل.");
        }
        return;
      }
      if(e.type==="pi.run_outcome"){
        if(p.kind==="no_text"&&activeSession?.id===id){
          const message=label(
            'Pi finished without an assistant text reply. Check Pi tool activity, the selected model, and provider credits. You can send a new message in this same conversation; nothing was resent automatically.',
            'أنهى Pi التشغيل دون رد نصي. راجع نشاط أدوات Pi والنموذج المختار ورصيد المزوّد. يمكنك إرسال رسالة جديدة في نفس المحادثة؛ لم تُعَد أي رسالة تلقائيًا.');
          const status=document.getElementById("submissionStatus");
          if(status&&!status.dataset.piProviderError){status.dataset.piProviderError="no_text";status.textContent=message;}
          const runtime=document.getElementById("runtimeStatus");
          if(runtime)runtime.textContent=message;
        }
        return;
      }
      if(e.type==="pi.provider_error"){clearActivity();presentProviderFailure(id,p.kind||"provider_error");return;}
      if(/^pi\.tool_execution_(start|update|end)$/.test(e.type)){
        // Pi SDK is the authority. Do not infer tool usage from model prose.
        const tool=String(p.toolName||""),callId=String(p.toolCallId||"");
        const finished=e.type==="pi.tool_execution_end";
        if(tool&&callId){
          clearWaitingReceipt();
          const args=p.args&&typeof p.args==="object"?p.args:{};
          const file=relativeFile(args.path||args.filePath||"",row)||liveTools.get(callId)?.file||"";
          const previous=liveTools.get(callId),started=previous?.started??performance.now();
          if(!finished){liveTools.set(callId,{file,started});if(liveTools.size>200)liveTools.delete(liveTools.keys().next().value);}else liveTools.delete(callId);
          const names={delete:label("Deleting project path","جارٍ حذف ملف أو مجلد"),read:label("Reading file","جارٍ قراءة الملف"),write:label("Writing file","جارٍ كتابة الملف"),edit:label("Editing file","جارٍ تعديل الملف"),grep:label("Searching file contents","جارٍ البحث في محتويات الملفات"),find:label("Finding project files","جارٍ البحث عن ملفات المشروع"),ls:label("Listing files","جارٍ عرض الملفات"),todo:label("Updating task list","جارٍ تحديث قائمة المهام"),project_preview:label("Checking preview","جارٍ فحص المعاينة")};
          markActivity((finished?(p.isError?label("Tool failed","تعذرت الأداة"):label("Tool completed","اكتملت الأداة")):(names[tool]||label("Running tool","جارٍ تشغيل أداة")))+ " · "+(file||tool));
          if(tool==="project_preview"&&args.operation==="browse"&&!finished)
            markActivity(label("Testing in the preview browser","جارٍ الاختبار في متصفح المعاينة"));
          if(tool==="project_preview"&&finished&&p.result?.details?.operation==="browse"){
            const result=p.result.details;
            if(Number.isInteger(result.completed)&&Number.isInteger(result.requested))
              markActivity(label("Preview browser steps completed","الخطوات المنفذة في متصفح المعاينة")+" · "+result.completed+"/"+result.requested);
          }
          const operation=["read","grep","find","ls"].includes(tool)?"inspected":tool==="delete"?"deleted":"changed";
          window.renderWorkspaceEventLine?.("activity",{
            native:true,workspace_id:row.workspace_id,
            id:callId,tool,status:finished?(p.isError?"error":"completed"):"running",
            stage:"tool_activity",files:file?[{path:file,operation}]:[],
            ...(finished?{duration_ms:Math.max(0,performance.now()-started)}:{}),
            ...(finished&&p.isError?{error_kind:toolError({error:{code:p.errorCode||"TOOL_FAILED"}})}:{})
          });
        }
        const preview=p.result?.details;
        if(finished&&!p.isError&&tool==="project_preview"&&preview?.operation==="start"&&
           (["running","building","static_available"].includes(preview.state)||preview.reason==="external_preview_consent_required")&&activeSession?.id===id)
          void window.openAgentProjectPreview?.(row.workspace_id,id,preview.reason==="external_preview_consent_required");
        if(finished&&tool==="todo")
          void window.refreshWorkspaceTodos?.(true);
        if(finished&&!p.isError&&["write","edit","delete","bash","apply_patch"].includes(tool))
          filesChanged();
        return;
      }
      if(e.type==="pi.message_end"){
        const m=p.message;
        if(m?.role==="assistant"){
          const content=Array.isArray(m.content)?m.content.filter(x=>x?.type==="text").map(x=>x.text||"").join(""):"";
          if(content.trim()){
            if(firstTextAt===null)markActivity(label("Receiving model reply","جارٍ استلام رد النموذج"),{text:true});
            piReply(id,content,true);
            // A genuine text reply supersedes stale errors from prior runs.
            if(activeSession?.id===id){
              const status=document.getElementById("submissionStatus");
              if(status){delete status.dataset.piProviderError;status.textContent="";}
              const runtime=document.getElementById("runtimeStatus");
              if(runtime&&/HTTP 413|rate limit|رصيد|فشل|تعذر|دون رد/i.test(runtime.textContent||""))
                runtime.textContent="";
            }
          }
        }
        return;
      }
      if(e.type==="pi.agent_start"){
        clearActivity();
        window.resetLiveToolActivity?.(id);
        clearWaitingReceipt();
        observedRunStart=true;
        markActivity(label("Waiting for the model’s first response","بانتظار أول استجابة من النموذج"));
        statuses.set(id,"submitted");
        if(activeSession?.id===id){
          const status=document.getElementById("submissionStatus");
          if(status)delete status.dataset.piProviderError;
        }
        return;
      }
      if(e.type==="pi.agent_settled"){
        clearActivity();
        window.finishLiveToolActivity?.(id);
        const finalState=statuses.get(id)==="failed"?"failed":"idle";
        statuses.set(id,finalState);statusEvents.set(id,(statusEvents.get(id)||0)+1);
        if(activeSession?.id===id){
          activeSession.execution_status=finalState;
          const submission=document.getElementById("submissionStatus");
          if(submission&&!submission.dataset.piProviderError)submission.textContent=p.aborted?
            label("Request stopped.","تم إيقاف الطلب."):
            label("Run ended. Check the reply, pending tasks and queued messages for their individual outcomes.","انتهى التشغيل. راجع الرد والمهام المعلقة والرسائل المنتظرة لمعرفة نتيجة كل منها.");
        }
        window.dispatchEvent(new CustomEvent("workspace-native-execution-changed",{detail:{sessionId:id,state:finalState}}));
        void history(id,true).then(async()=>{
          if(stream!==source||!current(id,user))return;
          await refreshMessages();
          clearPiReply(id);
          void Promise.resolve().then(()=>window.refreshWorkspaceTodos?.(true)).catch(()=>{});
          // LIVE's project files may have been written while the browser's
          // SSE connection was briefly unavailable. Re-read the owned Pi
          // filesystem after completion, not just after tool events.
          if(location.hostname==='opencode-gateway.codes')filesChanged();
        }).catch(err=>{if(stream===source&&current(id,user))
          document.getElementById("runtimeStatus").textContent=err.message;});
        return;
      }
      const session=p.sessionID||p.info?.sessionID||p.part?.sessionID;
      // info.id identifies an individual MESSAGE, not a Native session.
      if(session&&session!==row.runtime_id)return;
      if(!session&&e.type.startsWith('message.')){
        const messageID=p.info?.id||p.part?.messageID||p.messageID;
        if(!histories.get(id)?.messages.some(m=>m.info?.id===messageID))return;
      }
      if(!session&&e.type.startsWith('session.'))return;
      if(e.type==='file.edited'&&relativeFile(p.file,row))filesChanged();
      if(e.type==='message.part.updated'&&p.part?.type==='tool'){
        const activity=toolActivity(p.part,row);if(!['todowrite','todoread'].includes(activity.tool))window.renderWorkspaceEventLine?.('activity',activity);
        if(activity.status==='completed'&&activity.files.some(f=>f.operation!=='inspected')&&!changedTools.has(activity.id)){changedTools.add(activity.id);filesChanged();}
      }
      // Native accepts prompt_async before the provider attempts authentication.
      // Surface the actual provider failure classification even when no text is
      // generated; never expose raw exception bodies that could contain keys.
      const nativeIssue=e.type==='session.error'?p.error:
        e.type==='session.status'&&p.status?.type==='retry'
          ?{name:'RetryError',message:p.status.message}:
        e.type==='message.updated'&&p.info?.role==='assistant'?p.info.error:null;
      if(nativeIssue){
        const failure=window.nativeDirectTest?.classifyError(nativeIssue);
        const readable=failure?.message||label(
          'Pi reported an error from the selected provider.',
          'أبلغ Pi عن خطأ من مزود النموذج.');
        const token=String(failure?.kind||'unknown')+':'+String(p.info?.id||p.messageID||'current');
        const state=document.getElementById('runtimeStatus');
        if(state)state.textContent=readable;
        const submission=document.getElementById('submissionStatus');
        if(submission)submission.textContent=readable;
        if(!credentialAlerts.has(token)){
          credentialAlerts.add(token);
          if(credentialAlerts.size>20)credentialAlerts.delete(credentialAlerts.values().next().value);
          toast(readable);
        }
        // A model/provider error may be delivered as assistant.message.error
        // without a matching session.error event. Ask Native for the true
        // execution state instead of leaving the composer stuck on "working".
        void synchronizeStatus(row,id,()=>stream===source&&current(id,user))
          .then(()=>{
            if(stream!==source||!current(id,user))return;
            if(statuses.get(id)==='idle')statuses.set(id,'failed');
            if(activeSession?.id===id)activeSession.execution_status=statuses.get(id)||'failed';
            return window.refreshWorkspaceSessionStatus?.();
          }).catch(()=>{});
      }
      if(['session.status','session.idle','session.error'].includes(e.type))statusEvents.set(id,(statusEvents.get(id)||0)+1);
      if(e.type==='session.status')statuses.set(id,p.status?.type==='idle'?'idle':'submitted');
      if(e.type==='session.idle'&&statuses.get(id)!=='failed')statuses.set(id,'idle');
      if(e.type==='session.error')statuses.set(id,'failed');
      if(e.type.startsWith('message.')){const state=histories.get(id);if(state){state.journal?.push(e);if(!reduce(state.messages,e))needsSnapshot=true;reconcile(id,state.messages);}else needsSnapshot=true;dirty.messages=true;}
      if(e.type.startsWith('session.'))dirty.status=true;
      if(/^(permission|question)\./.test(e.type))dirty.controls=true;
      if(e.type.startsWith('todo.'))dirty.todos=true;
      if(Object.values(dirty).some(Boolean))schedule();
    };
    source.onopen=()=>{
      if(!current(id,user)||stream!==source)return;
      void synchronizeStatus(row,id,()=>current(id,user)&&stream===source)
        .catch(error=>{if(current(id,user)&&stream===source)$('#runtimeStatus').textContent=error.message;});
      disconnected=false;updateActivity();
      if(opened||location.hostname==='opencode-gateway.codes')filesChanged();
      needsSnapshot=opened||!histories.has(id);
      opened=true;dirty={messages:true,status:true,controls:true,todos:true};schedule();
    };
    source.onerror=()=>{if(current(id,user)&&stream===source){disconnected=true;updateActivity();$('#runtimeStatus').textContent=label('Pi reply stream disconnected; reconnecting…','انقطع بث رد Pi؛ جارٍ إعادة الاتصال…');}};
    const close=source.close.bind(source);source.close=()=>{clearTimeout(timer);clearTimeout(fileTimer);clearInterval(activityTimer);clearActivity();close();};
  }
  function stop(){stream?.close();stream=null;streamId='';}
  async function archives(id){
    const row=await context(id);
    return native(row.workspace_id,'session/'+encodeURIComponent(row.runtime_id)+'/archives');
  }
  async function readArchive(id,archiveId){
    if(!/^[0-9]{13}-[0-9a-f-]{36}\.jsonl$/i.test(archiveId))
      throw Error('Invalid conversation archive');
    const row=await context(id);
    return native(row.workspace_id,'session/'+encodeURIComponent(row.runtime_id)+'/archives/'+encodeURIComponent(archiveId));
  }
  // Project dashboard archive management does not switch the active session.
  // Gateway validates the owned project/workspace and returns its Pi directory;
  // the Native server independently enforces account+workspace scope.
  async function projectArchiveTarget(projectId,workspaceId){
    const user=owner();
    if(!user||!await ready())throw Error('Pi session authentication required');
    const generation=epoch;
    const ctx=await localProjectContext(String(workspaceId));
    if(owner()!==user||generation!==epoch)throw Error('Authenticated account changed');
    if(String(ctx.projectId)!==String(projectId))
      throw Error('Archive workspace does not belong to the selected project');
    if(!ctx.binding)return null;
    if(String(ctx.binding.workspace_id)!==String(workspaceId)||
       !/^pi_[0-9a-f]{32}$/i.test(ctx.binding.native_session_id))
      throw Error('The project has no confirmed Pi conversation binding');
    return {user,generation,root:ctx.root,id:ctx.binding.native_session_id};
  }
  async function projectArchiveRequest(projectId,workspaceId,archiveId,operation){
    const target=await projectArchiveTarget(projectId,workspaceId);
    if(!target){
      if(operation==='list')return {archives:[]};
      throw Error('No archived Pi conversations exist for this project');
    }
    const valid=()=>owner()===target.user&&epoch===target.generation;
    if(!valid())throw Error('Authenticated account changed');
    const base='session/'+encodeURIComponent(target.id)+'/archives';
    let result;
    if(operation==='list')result=await window.nativeDirectTest.direct(base,{directory:target.root});
    else{
      if(!/^[0-9]{13}-[0-9a-f-]{36}\.jsonl$/i.test(archiveId))
        throw Error('Invalid archived conversation identifier');
      const url=base+'/'+encodeURIComponent(archiveId);
      result=await window.nativeDirectTest.direct(url,{
        directory:target.root,...(operation==='delete'?{
          method:'DELETE',value:{confirm:'DELETE_PI_ARCHIVED_CHAT',archive_id:archiveId}
        }:{})
      });
    }
    if(!valid())throw Error('Authenticated account changed');
    return result;
  }
  const projectArchives=(projectId,workspaceId)=>
    projectArchiveRequest(projectId,workspaceId,null,'list');
  const projectArchiveMessages=(projectId,workspaceId,archiveId)=>
    projectArchiveRequest(projectId,workspaceId,archiveId,'read');
  const deleteProjectArchive=(projectId,workspaceId,archiveId)=>
    projectArchiveRequest(projectId,workspaceId,archiveId,'delete');
  async function resetContext(id){
    const row=await context(id);
    if(!activeWorkspace||String(row.workspace_id)!==String(activeWorkspace.id))
      throw Error(label('Choose the project before cleaning its context.','اختر المشروع قبل تنظيف سياقه.'));
    const result=await native(row.workspace_id,
      'session/'+encodeURIComponent(row.runtime_id)+'/reset_context',
      {confirm:'RESET_PROJECT_CONTEXT'},{timeout:30000});
    if(!result?.reset)throw Error(label('Pi did not confirm context reset.','لم يؤكد Pi تنظيف السياق.'));
    histories.delete(id);uncertain.delete(id);piLive.delete(id);
    statuses.set(id,'idle');
    try{sessionStorage.removeItem(storageKey('uncertain',id));}catch{}
    stop();
    if(activeSession?.id===id){
      activeSession.execution_status='idle';
      await start();
    }
    return result;
  }
  async function forceStop(id){
    const user=owner(),generation=epoch;
    sendGenerations.set(id,(sendGenerations.get(id)||0)+1);
    submissionsInFlight.get(id)?.abort();
    return coalesce('abort:'+id,async()=>{
      const row=await context(id);
      if(owner()!==user||epoch!==generation)throw Error('Authenticated account changed');
      // Abort immediately via the EXISTING Pi Native session endpoint.
      // A file-read/history request must never precede or gate cancellation.
      const stoppedResult=await native(row.workspace_id,'session/'+encodeURIComponent(row.runtime_id)+'/abort',{}, {timeout:8000});
      if(stoppedResult?.continuing){
        // The stopped submission is resolved by Pi; keep the queued messages
        // and allow later follow-ups without the old uncertain-receipt lock.
        uncertain.delete(id);
        try{sessionStorage.removeItem(storageKey('uncertain',id));}catch{}
        // Stop acknowledged; Pi is already executing the NEXT native queue
        // item. Do not wait for idle or mark this project as stopped.
        statuses.set(id,'submitted');
        if(current(id,user))activeSession.execution_status='submitted';
        void window.refreshWorkspaceQueue?.();
        return {status:'busy',continuing:true,pending:stoppedResult.pending||0};
      }
      let stopped=false;
      // Native abort may acknowledge while a running read/model is winding
      // down. Poll authoritative Native status; don't invent local idle.
      for(let attempt=0;attempt<10;attempt++){
        if(owner()!==user||epoch!==generation)throw Error('Authenticated account changed');
        const live=await native(row.workspace_id,'session/status',undefined,{timeout:8000});
        if(!live||typeof live!=='object'||Array.isArray(live))throw Error('Native session status is unavailable');
        const state=live[row.runtime_id];
        if(state===undefined||state?.type==='idle'){stopped=true;break;}
        if(attempt!==9)await new Promise(resolve=>setTimeout(resolve,850));
      }
      if(!stopped)throw Error(label('Native has not confirmed Stop yet. Keep your draft and retry Stop or Recover; no history was deleted.','لم يؤكد Pi التوقف بعد. احتفظ بالمسودة وحاول الإيقاف أو الاستعادة مجددًا؛ لم يُحذف سجل المحادثة.'));
      if(owner()!==user||epoch!==generation)throw Error('Authenticated account changed');
      uncertain.delete(id);try{sessionStorage.removeItem(storageKey('uncertain',id));}catch{}
      statuses.set(id,'idle');if(current(id,user))activeSession.execution_status='idle';
      return {status:'idle'};
    });
  }
  function waitForPiStream(source){
    if(!source||source.readyState===EventSource.CLOSED)return Promise.resolve(false);
    if(source.readyState===EventSource.OPEN)return Promise.resolve(true);
    return new Promise(resolve=>{
      const finish=(open)=>{
        clearTimeout(timer);
        source.removeEventListener('open',opened);
        source.removeEventListener('error',failed);
        resolve(open);
      };
      const opened=()=>finish(true);
      const failed=()=>{if(source.readyState===EventSource.CLOSED)finish(false);};
      const timer=setTimeout(()=>finish(false),12000);
      source.addEventListener('open',opened,{once:true});
      source.addEventListener('error',failed);
      if(source.readyState===EventSource.OPEN)opened();
      else failed();
    });
  }
  const sendLocks=new Map();
  async function send(id,payload){
    const key=owner()+':'+id;
    if(sendLocks.has(key))throw Error(label('Submission already in progress.','الإرسال جارٍ بالفعل.'));
    const lock={};sendLocks.set(key,lock);
    try{return await sendOnce(id,payload);}
    finally{if(sendLocks.get(key)===lock)sendLocks.delete(key);}
  }
  async function sendOnce(id,{text,providerID,modelID,agent,variant,files=[],budget=null}){
    const row=await context(id);
    if(!activeProject||!activeWorkspace||!activeSession||
       String(row.project_id)!==String(activeProject.id)||
       String(row.workspace_id)!==String(activeWorkspace.id)||
       String(activeSession.id)!==String(id))
      throw Error(label('Pi session is not bound to the current project. Select its project first.',
        'جلسة Pi ليست مرتبطة بالمشروع الحالي. اختر المشروع أولًا.'));
    if(blocked(id))throw Error(label('Recover this conversation before sending. Your draft is preserved.','استعد هذه المحادثة قبل الإرسال. مسودتك محفوظة.'));
    const user=owner(),sendEpoch=epoch,sendGeneration=sendGenerations.get(id)||0,seenStatus=statusEvents.get(id)||0;
    if(!budget)select(id,{providerID,modelID,agent,variant});
    if(streamId!==id)await start();
    let liveSource=stream;
    let opened=streamId===id&&await waitForPiStream(liveSource);
    const unchanged=()=>current(id,user)&&epoch===sendEpoch&&
      (sendGenerations.get(id)||0)===sendGeneration;
    if(!opened&&unchanged()){
      // Refresh a stale Pi cookie/closed SSE before the POST. No prompt has been dispatched.
      await start({force:true});
      liveSource=stream;
      opened=streamId===id&&await waitForPiStream(liveSource);
    }
    if(!unchanged()||stream!==liveSource)throw Error(label('Conversation changed. Request not sent.','تغيّرت المحادثة. لم يُرسل الطلب.'));
    if(!opened)throw Error(label('Pi event stream did not connect. Request not sent.','لم يتصل بث Pi المباشر. لم يُرسل الطلب.'));
    const bytes=new Uint8Array(14);crypto.getRandomValues(bytes);const alphabet='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
    const messageID='msg_'+((BigInt(Date.now())*4096n)&0xffffffffffffn).toString(16).padStart(12,'0')+Array.from(bytes,b=>alphabet[b%alphabet.length]).join('');
    window.dispatchEvent(new CustomEvent('native-prompt-identified',{detail:{sessionId:id,messageID}}));
    // Trusted preview policy now belongs to the LIVE Pi resource loader.
    // Preserve the original user prompt and existing budget signature.
    const parts=[{type:'text',text},...files.map(f=>({
      type:'file',
      mime:f.mime||({'png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','webp':'image/webp','pdf':'application/pdf','txt':'text/plain','json':'application/json'}[String(f.path||'').split('.').at(-1)?.toLowerCase()]||'application/octet-stream'),
      url:f.url||row.file_base+String(f.path).split('/').map(encodeURIComponent).join('/'),
      filename:f.name||String(f.path).split('/').at(-1)
    }))];
    const model={providerID,modelID};
    if(budget){
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(parts)));
      const partsDigest=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
      const signed=await native(row.workspace_id,
        'session/'+encodeURIComponent(row.runtime_id)+'/budget_state',{budget,model,partsDigest},{timeout:30000});
      if(typeof signed?.signature!=='string'||!current(id,user)||epoch!==sendEpoch||
         (sendGenerations.get(id)||0)!==sendGeneration)
        throw Error(label('Budget approval expired. Review the estimate again.',
          'انتهت صلاحية الموافقة. راجع التقدير مجددًا.'));
      budget={...budget,signature:signed.signature};
    }
    const pending={messageID,text,files:files.map(f=>({path:f.path,mime:f.mime,name:f.name})),providerID,modelID,agent,variant};uncertain.set(id,pending);try{if(!document.documentElement.hasAttribute('data-guest-workspace'))sessionStorage.setItem(storageKey('uncertain',id),JSON.stringify(pending));}catch{}
    const submissionController=new AbortController();submissionsInFlight.set(id,submissionController);
    let receipt=null;
    try{receipt=await native(row.workspace_id,'session/'+encodeURIComponent(row.runtime_id)+'/prompt_async',{
      messageID,model,queueMode:'followUp',
      ...(budget?{budget}:{}),
      ...(variant?{variant}:{}),...(agent?{agent}:{}),parts},{signal:submissionController.signal,
      timeout:files.some(f=>typeof f.url==='string'&&f.url.startsWith('data:'))?300000:30000});}
    catch(error){
      // A user-initiated Stop/attachment cancellation MUST release the
      // original submission immediately. A message-history GET can itself
      // remain blocked on an interrupted image read; do not await it here.
      // forceStop owns the subsequent Native abort + idle verification and
      // only that path clears the pending message receipt.
      if(submissionController.signal.aborted&&
         (sendGenerations.get(id)||0)!==sendGeneration&&
         owner()===user&&epoch===sendEpoch)
        throw Error(label('Submission interrupted by Stop. The session can resume after Native confirms idle.',
                          'قوطع إرسال المرفق بالإلغاء. يمكن متابعة المحادثة بعد أن يؤكد Pi التوقف.'));
      // A Pi bridge rejection tagged not_submitted is authoritative: the
      // prompt handler never called Pi's prompt() method. Keep the composer
      // draft intact, but do not lock the session in a false uncertainty
      // state. A network timeout or failure AFTER dispatch is different.
      if(error.receipt==='not_submitted'){
        if(owner()===user&&epoch===sendEpoch){
          uncertain.delete(id);
          try{sessionStorage.removeItem(storageKey('uncertain',id));}catch{}
          // On a model-mismatch 409, fetch authoritative Pi status. The
          // frontend may think the prior run is idle, hiding its Stop control.
          // Do not stop a live run or discard its queue automatically.
          if(error.status===409){
            try{await synchronizeStatus(row,id,()=>current(id,user));}
            catch{/* Preserve the original server rejection and draft. */}
          }
        }
        throw error;
      }
      // The HTTP response can fail after Native accepted an async prompt.
      // Resolve the exact Native message ID against authoritative history
      // before reporting uncertainty. Never send the prompt a second time.
      let confirmed=Boolean(pending.accepted);
      if(!confirmed&&owner()===user&&epoch===sendEpoch){
        try{
          const messages=await freshHistory(id);
          confirmed=Boolean(pending.accepted)||messages.some(message=>message.info?.id===messageID);
        }catch(_historyError){
          // Keep the original transport error and uncertain receipt.
        }
      }
      if(epoch!==sendEpoch||owner()!==user)throw Error('Authenticated account changed');
      if((sendGenerations.get(id)||0)!==sendGeneration)throw Error(label('Submission interrupted by Stop. Review history before sending again.','قوطع الطلب بالإيقاف. راجع السجل قبل الإرسال مجددًا.'));
      if(!confirmed){
        if(owner()===user&&(!error.status||error.status===408||error.status>=500))
          error.message=label('Pi receipt could not be confirmed. Draft preserved; recover the session before trying again.','تعذر تأكيد استلام Pi للطلب. المسودة محفوظة؛ استعد الجلسة قبل المحاولة مجددًا.')+
            (error.status?' (HTTP '+error.status+')':'')+
            (error.message?': '+String(error.message).slice(0,240):'');
        else if(owner()===user){uncertain.delete(id);try{sessionStorage.removeItem(storageKey('uncertain',id));}catch{}}
        throw error;
      }
    }finally{if(submissionsInFlight.get(id)===submissionController)submissionsInFlight.delete(id);}

    if(owner()!==user||epoch!==sendEpoch||(sendGenerations.get(id)||0)!==sendGeneration)return;
    
    uncertain.delete(id);try{sessionStorage.removeItem(storageKey('uncertain',id));}catch{}
    if(receipt?.handled===true){
      // Pi SDK returned "handled": an extension intercepted this input and
      // did NOT start the model. Do not leave the chat stuck in "submitted".
      statuses.set(id,'idle');
      if(activeSession?.id===id)activeSession.execution_status='idle';
    }else{
      if((statusEvents.get(id)||0)===seenStatus)statuses.set(id,'submitted');
      if(activeSession?.id===id)activeSession.execution_status=statuses.get(id)||'submitted';
    }
    // Pi continues on the server after navigation or browser disconnect.
    void window.refreshWorkspaceQueue?.();
    return {messageID,queued:receipt?.queued===true,handled:receipt?.handled===true,
      pending:receipt?.pending||0,unavailableImages:receipt?.unavailableImages||0,settled:['idle','failed'].includes(statuses.get(id))};
  }
  async function synchronizeReceipt(id,messageID,expectedText,existingIds=[]){
    const user=owner(),generation=epoch,known=new Set(existingIds);
    const normalize=value=>String(value||'').replace(/\r\n/g,'\n').trim();
    // Bounded authoritative reads bridge missed SSE events. They never POST.
    for(const delay of [0,350,1000,2000]){
      if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
      if(!current(id,user)||epoch!==generation)return false;
      try{
        const messages=await freshHistory(id);
        if(!current(id,user)||epoch!==generation)return false;
        await refreshMessages();
        const m=messages.find(item=>{
          if(item.info?.role!=='user'||known.has(item.info.id))return false;
          const value=visibleUserPrompt((item.parts||[]).filter(part=>part.type==='text'&&!part.synthetic&&!part.ignored).map(part=>part.text||'').join(''));
          return Boolean(value.trim())&&(item.info.id===messageID||
            (expectedText&&normalize(value)===normalize(expectedText)));
        });
        if(m)return true;
      }catch(error){
        if(!current(id,user)||epoch!==generation)return false;
      }
    }
    return false;
  }
  // Native owns both cancellation and subsequent execution. Never touch another session.
  async function replaceRunningModel(id,providerID,modelID){
    const row=await context(id),messages=await history(id,true);
    const last=[...messages].reverse().find(m=>m.info?.role==='user'&&m.info?.model);
    const previous=last?.info?.model;
    if(!previous||previous.providerID===providerID&&previous.modelID===modelID)
      throw Error(label('The running model has not changed; wait for this turn or stop it.','لم يتغير النموذج الجاري؛ انتظر انتهاء هذا الرد أو أوقفه.'));
    const live=await native(row.workspace_id,'session/status');
    if(!live||typeof live!=='object'||Array.isArray(live))throw Error('Native session status is unavailable');
    if((live[row.runtime_id]?.type||'idle')==='idle')return {interrupted:false,previous};
    await sessionRequest(id,'abort',{});
    // Confirm native completion before allowing the replacement prompt.
    const check=await native(row.workspace_id,'session/status');
    if(!check||typeof check!=='object'||Array.isArray(check))throw Error('Native session status is unavailable');
    if((check[row.runtime_id]?.type||'idle')!=='idle')throw Error(label('Pi is still stopping. Retry after it becomes idle.','Pi ما زال يوقف التنفيذ؛ أعد المحاولة بعد توقفه.'));
    statuses.set(id,'idle');
    return {interrupted:true,previous};
  }
  function pendingAttachment(id){
    let item=uncertain.get(id);
    if(!item){try{item=JSON.parse(sessionStorage.getItem(storageKey('uncertain',id))||'null');}catch{}}
    if(item&&Array.isArray(item.files)&&item.files.length)return true;
    const messages=histories.get(id)?.messages||[];
    const lastUser=[...messages].reverse().find(m=>m.info?.role==='user');
    // Native history is authoritative for accepted attachments; do not
    // fabricate a separate upload/attachment execution state.
    return Boolean(lastUser?.parts?.some(part=>part.type==='file')&&statuses.get(id)==='submitted');
  }
  async function cancelPendingAttachment(id){
    const user=owner(),generation=epoch;
    // The UI only exposes this action for a known attachment operation.
    // Do NOT query Native history before Stop: a blocked file read can make
    // that request hang and prevent the abort from ever being sent.
    if(!pendingAttachment(id))
      throw Error(label('No attachment task in this conversation.','لا توجد مهمة مرفق في هذه المحادثة.'));
    await forceStop(id);
    if(owner()!==user||generation!==epoch)throw Error('Authenticated account changed');
    if(current(id,user)){activeSession.execution_status='idle';await start();}
    return {cancelled:true};
  }
  async function recover(id,{release=false}={}){
    const user=owner(),generation=epoch;
    const result=await coalesce('recover:'+id,async()=>{
      const row=await context(id);await freshHistory(id);
      await synchronizeStatus(row,id,()=>owner()===user&&epoch===generation);
      if(owner()!==user||epoch!==generation)throw Error('Authenticated account changed');
      return {blocked:blocked(id),status:statuses.get(id)||'idle'};
    });
    if(release&&result.blocked){
      if(result.status!=='idle')throw Error(label('Stop the running conversation before clearing uncertainty.','أوقف المحادثة الجارية قبل إزالة حالة عدم اليقين.'));
      if(owner()!==user||epoch!==generation)throw Error('Authenticated account changed');
      uncertain.delete(id);try{sessionStorage.removeItem(storageKey('uncertain',id));}catch{}
      result.blocked=false;result.released=true;
    }
    if(current(id,user)){activeSession.execution_status=result.status;await start();}
    return result;
  }
  function blocked(id){if(uncertain.has(id))return true;try{return Boolean(sessionStorage.getItem(storageKey('uncertain',id)));}catch{return false;}}
  async function permissions(box,provided){
    const id=activeSession?.id,user=owner();if(!id||!box)return;
    const pending=[...new Map((provided||await requests('permission',id)).map(item=>[item.id,item])).values()];if(!current(id,user))return;
    const row=await context(id);if(!current(id,user))return;
    const signature=user+':'+id+':'+(typeof lang==='undefined'?'en':lang)+':'+JSON.stringify(pending);if(box.nativeSignature===signature)return;box.nativeSignature=signature;box.replaceChildren();box.hidden=!pending.length;
    const names={read:['Read file','قراءة ملف'],edit:['Edit file','تعديل ملف'],write:['Write file','كتابة ملف'],apply_patch:['Apply file changes','تطبيق تغييرات الملفات'],glob:['Find files','البحث عن الملفات'],grep:['Search content','البحث في المحتوى'],list:['List files','عرض الملفات'],question:['Question','سؤال'],todowrite:['Update tasks','تحديث المهام'],todoread:['Read tasks','قراءة المهام']};
    const groups=new Map();for(const item of pending){const key=item.permission;let group=groups.get(key);if(!group){group=[];groups.set(key,group);}group.push(item);}
    for(const [permission,items] of groups){
      const section=document.createElement('section');section.className='native-permission-group';
      const heading=document.createElement('h3');heading.textContent=label('Permission requested: ','طلب موافقة: ')+(names[permission]?label(...names[permission]):label('Restricted operation','عملية مقيّدة'))+' · '+items.length;section.append(heading);
      // One explicit click for this displayed snapshot only; future requests are
      // never included. Each request still passes the existing server checks.
      if(items.length>1&&names[permission]){
        const batch=document.createElement('button');batch.type='button';batch.dataset.reply='batch-once';batch.textContent=label('Allow displayed requests once','السماح للطلبات المعروضة مرة واحدة')+' ('+items.length+')';
        const keys=items.map(item=>user+':'+id+':'+item.id);batch.disabled=keys.some(key=>permissionReplies.has(key));
        batch.onclick=async()=>{
          if(!current(id,user)||keys.some(key=>permissionReplies.has(key)))return;
          keys.forEach(key=>permissionReplies.add(key));section.querySelectorAll('button').forEach(button=>button.disabled=true);
          try{for(const item of items){if(!current(id,user))break;await api('/api/sessions/'+id+'/permissions/'+encodeURIComponent(item.id),{method:'POST',body:JSON.stringify({reply:'once'})});}}
          catch(error){if(current(id,user))toast(error.message);}
          finally{keys.forEach(key=>permissionReplies.delete(key));if(current(id,user)){box.nativeSignature='';try{await refreshPermissions();}catch(error){section.querySelectorAll('button').forEach(button=>button.disabled=false);toast(error.message);}}}
        };section.append(batch);
      }
      for(const item of items){const actionKey=user+':'+id+':'+item.id;const card=document.createElement('div');card.className='chat-approval';card.dataset.permissionId=item.id;
        const candidates=['read','edit','write','apply_patch'].includes(permission)?[item.metadata?.filepath,...(item.patterns||[])]:['glob','grep','list'].includes(permission)?[item.metadata?.path]:[];
        const paths=[...new Set(candidates.map(value=>relativeFile(value,row)).filter(Boolean))].slice(0,8);
        if(paths.length){const list=document.createElement('ul');for(const path of paths){const li=document.createElement('li');li.textContent=path;li.dir='auto';list.append(li);}card.append(list);}
        // Native direct TEST keeps permission replies in Pi: once/reject only.
        // Gateway's legacy persistent remember endpoint is not a Native feature.
        const rememberFile=false; // Never use Python to read/patch Native permission state.
        const note=document.createElement('small');note.textContent=rememberFile?label('Allow once, or remember these files for later prompts in this conversation. The current run may still ask.','اسمح مرة، أو تذكّر هذه الملفات للرسائل القادمة في هذه المحادثة. قد يظل التشغيل الحالي يطلب الموافقة.'):window.nativeDirectTest?.testHost?.()?label('This Native permission request only.','طلب الإذن هذا داخل Pi فقط.'):label('This request only. Gateway verifies ownership and policy.','لهذا الطلب فقط. تتحقق البوابة من الملكية والسياسة.');card.append(note);
        const controls=document.createElement('div');controls.className='chat-approval-actions';
        for(const [text,reply] of [[label('Allow once','السماح مرة واحدة'),'once'],...(rememberFile?[[label('Remember these files','تذكّر هذه الملفات'),'remember']]:[]),[label('Reject','رفض'),'reject']]){const button=document.createElement('button');button.textContent=text;button.type='button';button.dataset.reply=reply;
          button.disabled=permissionReplies.has(actionKey)||reply==='once'&&!names[permission];
          button.onclick=async()=>{
            if(!current(id,user)||permissionReplies.has(actionKey))return;permissionReplies.add(actionKey);card.dataset.sending='1';card.setAttribute('aria-busy','true');card.querySelectorAll('button').forEach(n=>n.disabled=true);
            try{if(!current(id,user))return;await api('/api/sessions/'+id+'/permissions/'+encodeURIComponent(item.id),{method:'POST',body:JSON.stringify({reply})});if(!current(id,user))return;permissionReplies.delete(actionKey);box.nativeSignature='';await refreshPermissions();}
            catch(error){permissionReplies.delete(actionKey);if(!current(id,user))return;delete card.dataset.sending;card.removeAttribute('aria-busy');card.querySelectorAll('button').forEach(n=>n.disabled=n.dataset.reply==='once'&&!names[permission]);toast(error.message);}
          };controls.append(button);
        }card.append(controls);section.append(card);
      }box.append(section);
    }
  }
  async function discovery(id,{force=false}={}){
    if(!force&&snapshots.has(id)&&Date.now()-snapshots.get(id).loadedAt<60000)return snapshots.get(id);
    if(discoveryReads.has(id))return discoveryReads.get(id);
    const generation=epoch,user=owner(),job=loadDiscovery(id,{force}).then(value=>{if(generation!==epoch||user!==owner())throw Error('Authenticated account changed');snapshots.set(id,value);return value;});discoveryReads.set(id,job);
    try{return await job;}finally{if(discoveryReads.get(id)===job)discoveryReads.delete(id);}
  }
  async function loadDiscovery(id,{force=false}={}){
    const directMode=Boolean(window.nativeDirectTest?.active?.());
    // The connection dashboard owns one shared account inventory, backed by
    // Pi's actual Native catalog. Opening a project must not reload it.
    // Use the configured/connected Native providers (cached) for the composer,
    // not the full 7 MB discovery catalog.
    const inventory=directMode?await window.nativeDirectTest.workspaceRegistry({force}):null;
    const [providers,agents]=directMode
      ?[inventory.data,inventory.agents]
      :await Promise.all([native(id,'provider'),native(id,'agent')]);
    if(!Array.isArray(providers.all)||!Array.isArray(providers.connected)||!Array.isArray(agents))
      throw Error('Invalid native discovery schema');
    const connected=new Set(providers.connected);
    // Show the saved Pi provider catalog automatically, including unlinked
    // providers for read-only model browsing. Only verified connections
    // can execute; catalog visibility is never permission to use an API key.
    const first=[...providers.all].filter(
      (p,i,rows)=>p?.id&&rows.findIndex(q=>q?.id===p.id)===i
    ).sort((a,b)=>String(a.name||a.id).localeCompare(String(b.name||b.id)));
    return {native:true,loadedAt:Date.now(),workspace_id:String(id),health:{healthy:true},
      version:configuration.version,status:'ready',errors:{},
      agents:agents.filter(a=>a?.name&&!a.hidden&&['primary','all'].includes(a.mode)),
      default_agent:null,generation:'pi-native',revision:'pi-catalog',
      policy_revision:'pi-native',free_default_provider:providers.free_default_provider||null,
      preferred_customer_model:providers.preferred_customer_model||null,
      budget_modes:providers.budget_modes||{analysis:false,execution:false},
      providers:first.map(p=>({
        ...p,connected:connected.has(p.id),allowed:p.allowed!==false,visible:true,
        default_model:providers.default?.[p.id],
        models:Object.entries(p.models||{}).filter(([,m])=>m?.enabled!==false)
          .map(([mid,m])=>({...m,id:mid,allowed:true,visible:true}))
      }))};
  }
  async function budgetState(id){
    const row=await context(id);
    return native(row.workspace_id,'session/'+encodeURIComponent(row.runtime_id)+'/budget_state');
  }
  window.nativeSession={budgetState,ready,active,route,start,stop,send,synchronizeReceipt,recover,forceStop,resetContext,archives,readArchive,projectArchives,projectArchiveMessages,deleteProjectArchive,pendingAttachment,cancelPendingAttachment,replaceRunningModel,permissions,requests,discovery,select,selection,blocked,invalidate:id=>id?snapshots.delete(id):snapshots.clear(),peek:id=>snapshots.get(id),clear};
  window.addEventListener('authentication-cleared',clear);
  window.addEventListener('account-provider-changed',()=>{snapshots.clear();discoveryReads.clear();});
  window.addEventListener('native-agent-inventory-updated',event=>{
    if(event.detail?.owner===owner())snapshots.clear();
  });
})();
