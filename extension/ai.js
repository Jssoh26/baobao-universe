// AI requests originate only in the trusted extension popup, after the user previews text.
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id||s.tab||!['xb-ai-explain','xb-ai-save'].includes(m?.type))return;
 (async()=>{
  if(m.type==='xb-ai-save'){
   if(!/^[a-f0-9]{48}$/.test(m.token||''))throw Error('Paste the 48-character pairing code from the local backend.');
   await chrome.storage.session.set({aiToken:m.token});return {ok:true};
  }
  if(typeof m.text!=='string'||!m.text.trim()||m.text.length>2000)throw Error('Enter 1–2,000 characters to explain.');
  const {aiToken}=await chrome.storage.session.get('aiToken');if(!aiToken)throw Error('Start the local backend and pair it below first. Pairing is session-only.');
  if(!await chrome.permissions.contains({origins:['http://127.0.0.1/*']}))throw Error('Click Pair local AI to approve localhost access.');
  let response;try{response=await fetch('http://127.0.0.1:43187/explain',{method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+aiToken},body:JSON.stringify({text:m.text}),signal:AbortSignal.timeout(28000)})}catch{throw Error('Cannot reach local AI. Keep the backend terminal and Ollama running.');}
  const data=await response.json();if(!response.ok)throw Error(data.error||'Local AI request failed.');
  // The content script receives only the answer, never the pairing code.
  if(Number.isInteger(m.tabId))chrome.tabs.sendMessage(m.tabId,{type:'xb',action:'aiAnswer',answer:String(data.answer).slice(0,900)}).catch(()=>{});
  return {ok:true,answer:data.answer};
 })().then(reply,e=>reply({ok:false,error:e.message}));return true;
});
