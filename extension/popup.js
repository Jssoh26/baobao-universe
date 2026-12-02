(() => {
  'use strict';
  const $=s=>document.querySelector(s);
  if(typeof chrome==='undefined'||!chrome.runtime?.id||!chrome.tabs?.query||!chrome.scripting?.executeScript){
    document.title='Install Xiaobaobao in Chrome';$('main').innerHTML='<h2>Install the extension first</h2><p>This is an extension control panel, not a standalone HTML app.</p><ol><li>Open <strong>chrome://extensions</strong>.</li><li>Turn on <strong>Developer mode</strong>, then click <strong>Load unpacked</strong>.</li><li>Select the extracted folder containing <strong>manifest.json</strong>.</li><li>Open a normal website, then choose Xiaobaobao in Chrome’s Extensions menu and click <strong>Show on this page</strong>.</li></ol><p>When updating, replace files in the same folder, click Reload, and refresh your tabs.</p>';return;
  }
  const status=text=>$('#status').textContent=text;
  const run=fn=>async()=>{try{await fn();}catch(e){status(e?.message||'Please check Xiaobaobao’s Errors panel in chrome://extensions.');}};
  let profile;
  function renderProfile(p){
    if(!p)return;profile=p;
    const labels={sleeping:'☾ Resting',sleepy:'☾ Feeling sleepy',delighted:'♡ Delighted',content:'✦ Content',curious:'✧ Curious'};
    const descriptions={sleeping:'A 5–15 minute nap restores his energy. Tap or carry him to wake him gently.',sleepy:'He favours slower strolls, sitting and a short nap.',delighted:'He has energy for little waves, bounces and play.',content:'He balances short strolls, reading and quiet company.',curious:'He looks around, reads and gives small nearby paw gestures.'};
    $('#mood').textContent=labels[p.mood]||'✦ Content';$('#moodHelp').textContent=descriptions[p.mood]||descriptions.content;$('#bond').textContent=p.bond;
    for(const [id,value]of [['happy',p.happiness],['energy',p.energy],['friend',p.friendship]]){$('#'+id+'Text').textContent=Math.round(value)+'%';$('#'+id+'Meter').value=value;}
    const remaining=Math.max(0,p.napUntil-Date.now());$('#napStatus').textContent=remaining?`Nap ends in about ${Math.ceil(remaining/60000)} minute(s).`:`His mood is a local game state, not a reading of your emotions.`;
  }
  async function refreshProfile(){const r=await chrome.runtime.sendMessage({type:'xb-life',action:'get'});if(!r?.ok)throw Error(r?.error||'Could not load his profile. Reload the extension and try again.');renderProfile(r.profile);}
  async function current(){const [t]=await chrome.tabs.query({active:true,currentWindow:true});if(!t?.id)throw Error('Open a normal webpage in this Chrome window.');return t;}
  function supported(t){
    if(!/^https?:\/\//i.test(t.url||''))throw Error('Open a normal HTTP/HTTPS website. Browser internal pages, local files and New Tab are not supported.');
    const u=new URL(t.url);if(u.hostname==='chromewebstore.google.com'||(u.hostname==='chrome.google.com'&&u.pathname.startsWith('/webstore')))throw Error('Chrome blocks pets on its Web Store. Try another website.');return t;
  }
  async function send(action,value){
    const t=supported(await current());let r;
    try{r=await chrome.tabs.sendMessage(t.id,{type:'xb',action,value});}
    catch{if(action==='hide')return;await chrome.scripting.executeScript({target:{tabId:t.id},files:XiaobaobaoConfig.files});r=await chrome.tabs.sendMessage(t.id,{type:'xb',action,value});}
    if(r?.ok===false)throw Error(r.error||'Could not show the companion.');return r;
  }
  for(const b of document.querySelectorAll('[data-panel]'))b.onclick=()=>{
    for(const p of document.querySelectorAll('main > .panel'))p.hidden=p.id!==b.dataset.panel;
    for(const n of document.querySelectorAll('[data-panel]'))n.setAttribute('aria-pressed',String(n===b));window.scrollTo(0,0);
  };
  $('#show').onclick=run(async()=>{await chrome.storage.local.set({enabled:true});$('#enabled').checked=true;await send('show');status('He’s here. Click for his menu, or drag gently to carry him.');});
  for(const b of document.querySelectorAll('[data-action]'))b.onclick=run(async()=>{await send(b.dataset.action);if(['dance','ball'].includes(b.dataset.action))await chrome.runtime.sendMessage({type:'xb-life',action:'play'});if(['nap','wake','cuddle'].includes(b.dataset.action))await refreshProfile();status(b.dataset.action==='hide'?'Hidden on this page. Show brings him back.':'Done. A little moment together.');});
  $('#feed').onclick=run(async()=>{await send('feed',$('#food').value);await refreshProfile();status('Snack time. Favourite foods earn a warmer reaction; gains are gently rate-limited.');});
  $('#refreshState').onclick=run(refreshProfile);
  const booleans=['enabled','quiet','naturalRoutine','reactions','breakNudges','platforms','talkAnimation','showStats','seasonalAccent'];
  const numbers=['size','reactionGap','ballDuration'];
  for(const k of [...booleans,...numbers,'theme'])$('#'+k).onchange=run(async()=>{
    const value=k==='theme'?$('#'+k).value:numbers.includes(k)?Number($('#'+k).value):$('#'+k).checked;
    await chrome.storage.local.set({[k]:value});status('Preference saved locally.');
  });
  function selectAccessory(value){for(const b of document.querySelectorAll('[data-accessory]'))b.setAttribute('aria-pressed',String(b.dataset.accessory===value));}
  // Through the background so a linked browser also syncs what he wears.
  for(const b of document.querySelectorAll('[data-accessory]'))b.onclick=run(async()=>{const r=await chrome.runtime.sendMessage({type:'xb-life',action:'wear',accessory:b.dataset.accessory});if(!r?.ok)throw Error(r?.error||'Could not change his accessory.');selectAccessory(b.dataset.accessory);status(b.dataset.accessory==='none'?'Original little bear, no accessory.':'Wardrobe updated.');});
  async function access(){const s=await chrome.storage.local.get('automaticOrigins');const selected=s.automaticOrigins||[];const checks=await Promise.all(selected.map(p=>chrome.permissions.contains({origins:[p]})));const approved=selected.filter((_,i)=>checks[i]);$('#access').textContent=approved.length?'Approved automatic visits: '+approved.join(', '):selected.length?'Selected sites need Chrome’s permission. Use an Always option to grant access again.':'No automatic website visits selected.';}
  async function grant(origins){
    if(!await chrome.permissions.request({origins})){status('No permission granted. Show-once remains available.');return;}
    await chrome.storage.local.set({enabled:true});$('#enabled').checked=true;
    const r=await chrome.runtime.sendMessage({type:'xb-register',origins,visitOpenTabs:true});if(!r?.ok)throw Error(r?.error||'Could not enable automatic visits.');
    status(`Automatic visits enabled. ${r.shown||0} open tab(s) reached.${r.skipped?' Protected or discarded tabs were skipped.':''}`);await access();
  }
  $('#all').onclick=run(()=>grant(['https://*/*','http://*/*']));
  $('#site').onclick=run(async()=>{const t=supported(await current()),u=new URL(t.url);await grant([u.protocol+'//'+u.hostname+'/*']);});
  $('#revoke').onclick=run(async()=>{
    const {origins=[]}=await chrome.permissions.getAll();await chrome.storage.local.set({automaticOrigins:[]});
    const websites=origins.filter(p=>!p.includes('127.0.0.1'));
    if(websites.length)await chrome.permissions.remove({origins:websites});
    await chrome.runtime.sendMessage({type:'xb-register'});status('Automatic visits removed. Show-once and optional local AI remain available.');await access();
  });
  $('#exportProfile').onclick=run(async()=>{
    await refreshProfile();const data={format:'xiaobaobao-profile',version:XiaobaobaoConfig.version,profile:XiaobaobaoLife.normalize(profile)};
    const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download='xiaobaobao-companion-profile.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);status('Profile backup exported. Keep it somewhere safe for future restores.');
  });
  $('#importProfile').onchange=run(async()=>{
    const file=$('#importProfile').files[0];if(!file)return;if(file.size>16000)throw Error('Please choose a Xiaobaobao profile smaller than 16 KB.');
    const data=JSON.parse(await file.text());if(data.format!=='xiaobaobao-profile')throw Error('That file is not a Xiaobaobao profile.');
    const r=await chrome.runtime.sendMessage({type:'xb-profile-import',profile:data.profile});if(!r?.ok)throw Error(r?.error||'Could not restore this profile.');renderProfile(r.profile);status('Companion profile restored. Website permissions and AI credentials were not changed.');$('#importProfile').value='';
  });
  $('#extensionId').textContent=chrome.runtime.id;
  $('#pairAI').onclick=run(async()=>{
    const token=$('#aiToken').value.trim();if(!/^[a-f0-9]{48}$/.test(token))throw Error('Paste the 48-character pairing code from the local backend.');
    if(!await chrome.permissions.request({origins:['http://127.0.0.1/*']}))throw Error('Localhost access was not granted.');
    const r=await chrome.runtime.sendMessage({type:'xb-ai-save',token});if(!r?.ok)throw Error(r?.error||'Pairing failed.');$('#aiToken').value='';status('Paired for this Chrome session. Try a simple explanation.');
  });
  $('#capture').onclick=run(async()=>{
    const t=supported(await current());
    const result=await chrome.scripting.executeScript({target:{tabId:t.id},func:()=>{
      const selected=window.getSelection()?.toString().trim();if(selected)return selected.slice(0,2000);
      // Explicit capture only. Check one focused field and one search field, no full-page text scan.
      const first=document.querySelector('input[type="search"],input[name="q"],input[name="query"],textarea[name="q"]');
      for(const field of [document.activeElement,first]){
        if(field instanceof HTMLInputElement&&['password','email','tel','hidden','file'].includes(field.type))continue;
        if(field?.matches('input[type="search"],input[name="q"],input[name="query"],textarea[name="q"]')&&field.value?.trim())return field.value.trim().slice(0,2000);
      }return '';
    }});
    const text=result[0]?.result||'';if(!text)throw Error('Select text on the page first, or type your question below. Chrome’s address bar cannot be read.');$('#query').value=text;status('Review this text. Only Explain simply sends it to local AI.');
  });
  $('#explain').onclick=run(async()=>{
    const text=$('#query').value.trim();if(!text)throw Error('Enter or select something to explain.');$('#explain').disabled=true;$('#aiResult').textContent='Thinking quietly…';
    try{const t=await current();await send('show').catch(()=>{});const r=await chrome.runtime.sendMessage({type:'xb-ai-explain',text,tabId:t.id});if(!r?.ok)throw Error(r?.error||'Local AI could not answer.');$('#aiResult').textContent=r.answer;status('Local AI explanation. Please check important details.');}
    catch(e){$('#aiResult').textContent='';throw e;}finally{$('#explain').disabled=false;}
  });
  chrome.storage.onChanged.addListener((c,area)=>{if(area!=='local')return;if(c.companionProfile)renderProfile(XiaobaobaoLife.summary(c.companionProfile.newValue));});
  (async()=>{
    const s=await chrome.storage.local.get(XiaobaobaoConfig.defaults);
    for(const k of booleans)$('#'+k).checked=!!s[k];for(const k of numbers)$('#'+k).value=s[k];$('#theme').value=s.theme;selectAccessory(s.accessory);
    await access();await refreshProfile();
  })().catch(e=>status(e.message));

  // ---- Optional Baobao Universe sync ----
  const sync=(op,extra={})=>chrome.runtime.sendMessage({type:'xb-sync',op,...extra}).then(r=>{if(!r?.ok)throw Error(r?.error||'Sync failed.');return r.result;});
  const when=t=>t?new Date(t).toLocaleString([], {hour:'numeric',minute:'2-digit',day:'numeric',month:'short'}):'never';
  let pendingChoice=null;
  function showChoice(cloudPet){
    const local=profile?`friendship ${Math.round(profile.friendship)}%, ${profile.snacks} snacks`:'this browser’s pet';
    $('#syncChoice').hidden=false;$('#syncLink').hidden=true;$('#syncLinked').hidden=true;
    if(cloudPet){
      pendingChoice=['keep_cloud','use_extension'];
      $('#syncChoiceTitle').textContent='Which Xiaobaobao should we keep?';
      $('#syncChoiceText').textContent=`Your account already has a Xiaobaobao (friendship ${Math.round(cloudPet.friendship)}%, ${cloudPet.snacks} snacks). This browser’s has ${local}. Choose one: the other is set aside, not merged.`;
      $('#syncChoiceA').textContent='Keep the website’s Xiaobaobao';$('#syncChoiceB').textContent='Use this browser’s Xiaobaobao';
    }else{
      pendingChoice=['imported','start_fresh'];
      $('#syncChoiceTitle').textContent='Bring him along?';
      $('#syncChoiceText').textContent=`Import this browser’s Xiaobaobao (${local}) into Baobao Universe once, or start with a brand-new one there.`;
      $('#syncChoiceA').textContent='Import this browser’s Xiaobaobao';$('#syncChoiceB').textContent='Start fresh';
    }
  }
  async function renderSync(){
    const st=await sync('status');
    $('#syncLink').hidden=st.linked;$('#syncLinked').hidden=!st.linked||!st.importDecided;$('#syncChoice').hidden=!(st.linked&&!st.importDecided);
    if(st.linked&&!st.importDecided)showChoice(st.cloudPet);
    $('#syncState').textContent=!st.linked?'Not linked. Everything stays on this computer.'
      :!st.importDecided?'Linked. Choose which Xiaobaobao to keep to start syncing.'
      :`Linked · last synced ${when(st.lastSyncAt)}${st.pending?` · ${st.pending} change(s) waiting to sync`:''}${st.lastError?` · ${st.lastError}`:''}`;
  }
  $('#syncPair').onclick=run(async()=>{const r=await sync('pair',{code:$('#syncCode').value,deviceName:'Chrome · Xiaobaobao '+XiaobaobaoConfig.version});$('#syncCode').value='';void r;await renderSync();status('Linked. One more step: choose which Xiaobaobao to keep.');});
  const decide=i=>run(async()=>{await sync('choose',{choice:pendingChoice[i]});pendingChoice=null;await refreshProfile();await renderSync();const s=await chrome.storage.local.get('accessory');selectAccessory(s.accessory);status('Synced with Baobao Universe.');});
  $('#syncChoiceA').onclick=decide(0);$('#syncChoiceB').onclick=decide(1);
  $('#syncNow').onclick=run(async()=>{await sync('now');await refreshProfile();await renderSync();status('Synced.');});
  $('#syncUnlink').onclick=run(async()=>{if(!confirm('Unlink this browser? He stays here as he is now, and stops syncing.'))return;await sync('unlink');await renderSync();status('Unlinked. Xiaobaobao stays on this computer.');});
  renderSync().catch(()=>{});
})();