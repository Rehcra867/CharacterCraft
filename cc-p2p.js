
(function(){
  const SUPABASE_URL='https://mvjqfdlnjertvkrzigpp.supabase.co';
  const SUPABASE_KEY='eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12anFmZGxuamVydHZrcnppZ3BwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc0OTAwNzIsImV4cCI6MjExMzA2NjA3Mn0.32js9NcLwYSnEdFsJTsaotgGm9jjyOrID0XwPK8YARs';
  const DB_NAME='character_craft_5e';
  const STORE='image_blobs';
  const PEER = localStorage.getItem('cc_peer_id') || (function(){ const id='p_'+Math.random().toString(36).slice(2)+Date.now().toString(36); localStorage.setItem('cc_peer_id',id); return id; })();
  let pc=null, dc=null, seenIds=new Set(), pollTimer=null, helloTimer=null, connectedPeer=null;

  function headers(extra){ return Object.assign({'apikey':SUPABASE_KEY,'Authorization':'Bearer '+SUPABASE_KEY,'Content-Type':'application/json'}, extra||{}); }
  async function sigSend(to, kind, payload){
    const body = {from_peer:PEER, to_peer:to, kind:kind, payload:JSON.stringify(payload)};
    await fetch(SUPABASE_URL+'/rest/v1/cc_signals', {method:'POST', headers:headers({'Prefer':'return=minimal'}), body:JSON.stringify(body)});
  }
  async function sigPoll(){
    const since = new Date(Date.now()-30000).toISOString();
    const r = await fetch(SUPABASE_URL+'/rest/v1/cc_signals?to_peer=eq.'+encodeURIComponent(PEER)+'&created_at=gt.'+encodeURIComponent(since)+'&order=id.asc&limit=50', {headers:headers()});
    if(!r.ok) return [];
    const rows = await r.json();
    const out=[];
    for(const row of rows){ if(seenIds.has(row.id)) continue; seenIds.add(row.id); out.push(row); }
    return out;
  }
  async function sigCleanup(){
    const old = new Date(Date.now()-60000).toISOString();
    try{ await fetch(SUPABASE_URL+'/rest/v1/cc_signals?created_at=lt.'+encodeURIComponent(old), {method:'DELETE', headers:headers()}); }catch(e){}
  }

  function openDb(){ return new Promise((res,rej)=>{ const r=indexedDB.open(DB_NAME); r.onsuccess=()=>res(r.result); r.onerror=()=>rej(r.error); }); }
  function hasStore(db){ return db.objectStoreNames.contains(STORE); }
  function idbGetAll(db){
    return new Promise((res,rej)=>{ if(!hasStore(db)){res({});return;} const tx=db.transaction(STORE,'readonly'); const st=tx.objectStore(STORE); const rk=st.getAllKeys(); const rv=st.getAll(); let k,v; rk.onsuccess=()=>k=rk.result; rv.onsuccess=()=>v=rv.result; tx.oncomplete=()=>{ const o={}; (k||[]).forEach((kk,i)=>o[kk]=v[i]); res(o); }; tx.onerror=()=>rej(tx.error); });
  }
  function idbPut(db,key,val){ return new Promise((res,rej)=>{ if(!hasStore(db)){res();return;} const tx=db.transaction(STORE,'readwrite'); tx.objectStore(STORE).put(val,key); tx.oncomplete=()=>res(); tx.onerror=()=>rej(tx.error); }); }

  async function blobToBase64(blob){
    if(typeof blob === 'string') return {type:'string', data:blob};
    const b = blob instanceof Blob ? blob : new Blob([blob]);
    return await new Promise((res,rej)=>{ const fr=new FileReader(); fr.onload=()=>{ const s=String(fr.result); res({type:'dataurl', data:s, mime:b.type||'application/octet-stream'}); }; fr.onerror=()=>rej(fr.error); fr.readAsDataURL(b); });
  }
  function base64ToBlob(obj){
    if(obj.type==='string') return obj.data;
    const s=obj.data; const i=s.indexOf(','); const b64=i>=0?s.slice(i+1):s; const bin=atob(b64); const bytes=new Uint8Array(bin.length); for(let j=0;j<bin.length;j++) bytes[j]=bin.charCodeAt(j); return new Blob([bytes], {type:obj.mime||'application/octet-stream'});
  }

  async function getManifest(){
    const db=await openDb(); const all=await idbGetAll(db); db.close();
    const m={}; for(const k of Object.keys(all)){ const v=all[k]; const size = (v && v.size) ? v.size : (typeof v==='string'?v.length:0); m[k]=size; }
    return m;
  }

  async function sendImages(keys){
    const db=await openDb(); const all=await idbGetAll(db); db.close();
    for(const k of keys){
      if(!all[k]) continue;
      const payload = await blobToBase64(all[k]);
      const msg = JSON.stringify({t:'img', k:k, p:payload});
      // send in chunks if large
      const CH=16000;
      if(msg.length <= CH){ dc.send(msg); }
      else {
        const id = 'x_'+Math.random().toString(36).slice(2);
        const total = Math.ceil(msg.length/CH);
        for(let i=0;i<total;i++){ dc.send(JSON.stringify({t:'chunk', id:id, i:i, total:total, d:msg.slice(i*CH,(i+1)*CH)})); await new Promise(r=>setTimeout(r,10)); }
      }
      await new Promise(r=>setTimeout(r,20));
    }
    dc.send(JSON.stringify({t:'done'}));
  }

  const chunkBuf = {};
  async function handleMsg(ev){
    try{
      const msg = JSON.parse(ev.data);
      if(msg.t==='chunk'){
        const b = chunkBuf[msg.id] || {total:msg.total, parts:{}};
        b.parts[msg.i]=msg.d; chunkBuf[msg.id]=b;
        if(Object.keys(b.parts).length===b.total){
          let full=''; for(let i=0;i<b.total;i++) full+=b.parts[i];
          delete chunkBuf[msg.id];
          await handleMsg({data:full});
        }
        return;
      }
      if(msg.t==='manifest'){
        const mine = await getManifest();
        const want = [];
        for(const k of Object.keys(msg.m||{})){ if(mine[k]===undefined) want.push(k); }
        if(want.length) dc.send(JSON.stringify({t:'want', keys:want}));
        // also send what they might be missing
        const offer = [];
        for(const k of Object.keys(mine)){ if((msg.m||{})[k]===undefined) offer.push(k); }
        if(offer.length) sendImages(offer);
        if(!want.length && !offer.length) console.log('[cc-p2p] images already in sync');
        return;
      }
      if(msg.t==='want'){
        sendImages(msg.keys||[]);
        return;
      }
      if(msg.t==='img'){
        const db=await openDb(); await idbPut(db, msg.k, base64ToBlob(msg.p)); db.close();
        console.log('[cc-p2p] received image', msg.k);
        showP2PNotice('Synced image from other device: '+msg.k);
        return;
      }
      if(msg.t==='done'){
        console.log('[cc-p2p] sync done');
        return;
      }
    }catch(e){ console.warn('[cc-p2p] msg error', e); }
  }

  function showP2PNotice(text){
    let d=document.getElementById('cc-p2p-note');
    if(!d){ d=document.createElement('div'); d.id='cc-p2p-note'; d.style.cssText='position:fixed;bottom:16px;left:16px;background:#1565c0;color:#fff;padding:10px 14px;border-radius:8px;font:13px sans-serif;z-index:99999;box-shadow:0 4px 12px rgba(0,0,0,.4)'; document.body.appendChild(d); }
    d.textContent=text; setTimeout(()=>{ if(d.textContent===text) d.remove(); }, 4000);
  }

  function setupDC(channel){
    dc = channel;
    dc.onopen = async ()=>{ console.log('[cc-p2p] connected to', connectedPeer); showP2PNotice('P2P connected, syncing images...'); dc.send(JSON.stringify({t:'manifest', m: await getManifest()})); };
    dc.onmessage = handleMsg;
    dc.onclose = ()=>{ console.log('[cc-p2p] closed'); dc=null; pc=null; connectedPeer=null; };
  }

  async function makeOffer(toPeer){
    if(pc) return;
    connectedPeer = toPeer;
    pc = new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
    setupDC(pc.createDataChannel('cc'));
    pc.onicecandidate = (e)=>{ if(e.candidate) sigSend(toPeer,'ice',{candidate:e.candidate}); };
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await sigSend(toPeer,'offer',{sdp:pc.localDescription});
  }

  async function handleSignal(row){
    const payload = JSON.parse(row.payload||'{}');
    if(row.kind==='hello'){
      // if our id is "greater", we initiate to avoid collision
      if(PEER > row.from_peer && !pc) { await makeOffer(row.from_peer); }
      return;
    }
    if(row.kind==='offer'){
      if(pc) return;
      connectedPeer = row.from_peer;
      pc = new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]});
      pc.ondatachannel = (e)=>setupDC(e.channel);
      pc.onicecandidate = (e)=>{ if(e.candidate) sigSend(row.from_peer,'ice',{candidate:e.candidate}); };
      await pc.setRemoteDescription(payload.sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await sigSend(row.from_peer,'answer',{sdp:pc.localDescription});
      return;
    }
    if(row.kind==='answer'){
      if(pc && payload.sdp) await pc.setRemoteDescription(payload.sdp);
      return;
    }
    if(row.kind==='ice'){
      try{ if(pc && payload.candidate) await pc.addIceCandidate(payload.candidate); }catch(e){}
      return;
    }
  }

  async function announce(){ try{ await sigSend('all','hello',{peer:PEER}); }catch(e){} }
  async function loop(){
    try{
      const rows = await sigPoll();
      for(const r of rows){
        if(r.from_peer===PEER) continue;
        if(r.to_peer !== PEER && r.to_peer !== 'all') continue;
        await handleSignal(r);
      }
    }catch(e){}
  }

  async function start(){
    console.log('[cc-p2p] peer', PEER);
    await announce();
    helloTimer = setInterval(announce, 10000);
    pollTimer = setInterval(loop, 3000);
    setInterval(sigCleanup, 30000);
    loop();
  }

  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
