
(function(){
  const SUPABASE_URL = 'https://mvjqfdlnjertvkrzigpp.supabase.co';
  const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im12anFmZGxuamVydHZrcnppZ3BwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTc0OTAwNzIsImV4cCI6MjExMzA2NjA3Mn0.32js9NcLwYSnEdFsJTsaotgGm9jjyOrID0XwPK8YARs';
  const TABLE = 'cc_json_files';
  const DB_NAME = 'character_craft_5e';
  const STORE = 'json_files';
  const POLL_MS = 10000;
  let lastPush = {};
  let applyingRemote = false;
  let ready = false;

  function headers(extra){ return Object.assign({'apikey':SUPABASE_KEY,'Authorization':'Bearer '+SUPABASE_KEY,'Content-Type':'application/json'}, extra||{}); }

  async function sbGetAll(){
    const r = await fetch(SUPABASE_URL + '/rest/v1/' + TABLE + '?select=name,content,updated_at', {headers: headers()});
    if(!r.ok) throw new Error('sb get '+r.status);
    return await r.json();
  }
  async function sbUpsert(name, content){
    const body = {name:name, content:content, updated_at: new Date().toISOString()};
    const r = await fetch(SUPABASE_URL + '/rest/v1/' + TABLE + '?on_conflict=name', {
      method:'POST', headers: headers({'Prefer':'resolution=merge-duplicates,return=representation'}), body: JSON.stringify(body)
    });
    if(!r.ok){ const t=await r.text(); throw new Error('sb upsert '+r.status+' '+t); }
    const rows = await r.json();
    if(rows && rows[0]) lastPush[name] = rows[0].updated_at;
    return rows;
  }

  function openDb(){
    return new Promise((res,rej)=>{
      const req = indexedDB.open(DB_NAME); // open existing version, don't force
      req.onupgradeneeded = function(e){
        // Fresh browser: create minimal schema so we can write; Flutter will also work with this.
        const db = req.result;
        if(!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        if(!db.objectStoreNames.contains('image_blobs')) db.createObjectStore('image_blobs');
      };
      req.onsuccess = ()=>res(req.result);
      req.onerror = ()=>rej(req.error);
    });
  }
  function hasStore(db){ return db.objectStoreNames.contains(STORE); }
  function idbGetAll(db){
    return new Promise((res,rej)=>{
      if(!hasStore(db)) { res({}); return; }
      const tx = db.transaction(STORE,'readonly');
      const st = tx.objectStore(STORE);
      const req = st.getAllKeys();
      const req2 = st.getAll();
      let keys, vals;
      req.onsuccess = ()=>{ keys=req.result; };
      req2.onsuccess = ()=>{ vals=req2.result; };
      tx.oncomplete = ()=>{ const out = {}; (keys||[]).forEach((k,i)=>{ out[k]=vals[i]; }); res(out); };
      tx.onerror = ()=>rej(tx.error);
    });
  }
  function idbPut(db, name, value){
    return new Promise((res,rej)=>{
      if(!hasStore(db)) { res(); return; }
      const tx = db.transaction(STORE,'readwrite');
      tx.objectStore(STORE).put(value, name);
      tx.oncomplete = ()=>res();
      tx.onerror = ()=>rej(tx.error);
    });
  }

  async function waitForStore(timeoutMs){
    const t0 = Date.now();
    while(Date.now()-t0 < timeoutMs){
      try { const db = await openDb(); const ok = hasStore(db); db.close(); if(ok) return true; } catch(e){}
      await new Promise(r=>setTimeout(r, 500));
    }
    return false;
  }

  async function initialSync(){
    try{
      let remote = [];
      try { remote = await sbGetAll(); } catch(e){ console.warn('[cc-sync] remote fetch failed', e); }
      const remoteMap = {};
      remote.forEach(r=>{ remoteMap[r.name]=r; lastPush[r.name]=r.updated_at; });

      // If there is no local DB/store yet (fresh browser), wait a bit for Flutter to create it.
      let db = await openDb();
      if(!hasStore(db)){
        db.close();
        // Fresh browser: if we have remote data, create store and seed it now so app sees it.
        if(remote.length > 0){
          // reopen - onupgradeneeded will create store if version bump needed; but easier to bump
          // Instead, just wait for app to create? No, app loads after us.
          // Create store by upgrading version.
          await new Promise((res,rej)=>{
            const r = indexedDB.open(DB_NAME); // get current
            r.onsuccess = ()=>{
              const d = r.result;
              if(d.objectStoreNames.contains(STORE)){ d.close(); res(); return; }
              const v = d.version;
              d.close();
              const r2 = indexedDB.open(DB_NAME, v+1);
              r2.onupgradeneeded = ()=>{ const d2=r2.result; if(!d2.objectStoreNames.contains(STORE)) d2.createObjectStore(STORE); if(!d2.objectStoreNames.contains('image_blobs')) d2.createObjectStore('image_blobs'); };
              r2.onsuccess = ()=>{ r2.result.close(); res(); };
              r2.onerror = ()=>rej(r2.error);
            };
            r.onerror = ()=>rej(r.error);
          });
          db = await openDb();
        } else {
          // no remote data, no local store - nothing to do yet
          console.log('[cc-sync] no store and no remote data yet');
          return true;
        }
      }

      const local = await idbGetAll(db);
      let changed = false;

      // push local-only to remote
      for(const name of Object.keys(local)){
        if(!remoteMap[name]){
          try {
            const content = typeof local[name] === 'string' ? local[name] : JSON.stringify(local[name]);
            await sbUpsert(name, content);
            localStorage.setItem('cc_pushed_hash_'+name, hashSig(content));
            console.log('[cc-sync] pushed local->remote', name);
          } catch(e){ console.warn('[cc-sync] push failed', name, e); }
        }
      }
      // pull remote into local (remote wins on startup for cross-browser consistency)
      for(const r of remote){
        const localVal = local[r.name];
        const localStr = typeof localVal === 'string' ? localVal : (localVal==null?null:JSON.stringify(localVal));
        if(r.content == null) continue;
        if(localStr == null){
          await idbPut(db, r.name, r.content);
          localStorage.setItem('cc_pushed_hash_'+r.name, hashSig(r.content));
          changed = true;
          console.log('[cc-sync] pulled remote->local (new)', r.name);
        } else if(localStr !== r.content){
          try { localStorage.setItem('cc_backup_'+r.name, localStr); } catch(e){}
          await idbPut(db, r.name, r.content);
          localStorage.setItem('cc_pushed_hash_'+r.name, hashSig(r.content));
          changed = true;
          console.log('[cc-sync] pulled remote->local (update)', r.name);
        } else {
          localStorage.setItem('cc_pushed_hash_'+r.name, hashSig(r.content));
        }
      }
      db.close();
      const marker = 'cc_last_sync_reload';
      if(changed && !sessionStorage.getItem(marker)){
        sessionStorage.setItem(marker, '1');
        console.log('[cc-sync] applied remote changes, reloading');
        location.reload();
        return false;
      }
      sessionStorage.setItem(marker, '1');
      return true;
    } catch(e){
      console.warn('[cc-sync] initial sync error', e);
      return true;
    }
  }

  function hashSig(content){
    let hash = 0; for(let i=0;i<content.length;i++){ hash = ((hash<<5)-hash) + content.charCodeAt(i); hash |= 0; }
    return hash + ':' + content.length;
  }

  async function pushLocalChanges(){
    if(applyingRemote) return;
    try{
      const db = await openDb();
      if(!hasStore(db)){ db.close(); return; }
      const local = await idbGetAll(db);
      db.close();
      for(const name of Object.keys(local)){
        const content = typeof local[name] === 'string' ? local[name] : JSON.stringify(local[name]);
        const sig = hashSig(content);
        if(localStorage.getItem('cc_pushed_hash_'+name) === sig) continue;
        try { await sbUpsert(name, content); localStorage.setItem('cc_pushed_hash_'+name, sig); console.log('[cc-sync] pushed', name); }
        catch(e){ console.warn('[cc-sync] push failed', name, e); }
      }
    } catch(e){ /* silent */ }
  }

  async function pollRemote(){
    if(applyingRemote) return;
    try{
      const remote = await sbGetAll();
      const db = await openDb();
      if(!hasStore(db)){ db.close(); return; }
      const local = await idbGetAll(db);
      let changedNames = [];
      for(const r of remote){
        if(!r.content) continue;
        const prev = lastPush[r.name];
        if(prev === r.updated_at) continue;
        const localVal = local[r.name];
        const localStr = typeof localVal === 'string' ? localVal : (localVal==null?null:JSON.stringify(localVal));
        if(localStr !== r.content){
          const localSig = localStr==null ? null : hashSig(localStr);
          const pushedSig = localStorage.getItem('cc_pushed_hash_'+r.name);
          // apply remote if local was never changed locally since last push, or local missing
          if(localStr == null || localSig === pushedSig){
            applyingRemote = true;
            await idbPut(db, r.name, r.content);
            localStorage.setItem('cc_pushed_hash_'+r.name, hashSig(r.content));
            lastPush[r.name] = r.updated_at;
            changedNames.push(r.name);
            applyingRemote = false;
          } else {
            // conflict: keep remote for consistency, backup local
            applyingRemote = true;
            try { localStorage.setItem('cc_conflict_'+r.name, localStr); } catch(e){}
            await idbPut(db, r.name, r.content);
            localStorage.setItem('cc_pushed_hash_'+r.name, hashSig(r.content));
            lastPush[r.name] = r.updated_at;
            changedNames.push(r.name);
            applyingRemote = false;
          }
        } else {
          lastPush[r.name] = r.updated_at;
          localStorage.setItem('cc_pushed_hash_'+r.name, hashSig(r.content));
        }
      }
      db.close();
      if(changedNames.length) showSyncNotice(changedNames);
    } catch(e){ /* silent */ }
  }

  function showSyncNotice(names){
    let d = document.getElementById('cc-sync-notice');
    if(!d){ d = document.createElement('div'); d.id='cc-sync-notice';
      d.style.cssText='position:fixed;bottom:16px;right:16px;background:#2e7d32;color:#fff;padding:12px 16px;border-radius:8px;font:14px sans-serif;z-index:99999;box-shadow:0 4px 12px rgba(0,0,0,.4);cursor:pointer;max-width:320px';
      d.onclick=()=>location.reload();
      document.body.appendChild(d);
    }
    d.textContent='Synced from cloud: '+names.slice(0,3).join(', ')+(names.length>3?'...':'')+'. Click to reload.';
  }

  function hookIDB(){
    const origPut = IDBObjectStore.prototype.put;
    const origAdd = IDBObjectStore.prototype.add;
    const origDelete = IDBObjectStore.prototype.delete;
    function schedulePush(){ if(ready && !applyingRemote) { clearTimeout(window.__ccPushTimer); window.__ccPushTimer = setTimeout(pushLocalChanges, 1500); } }
    function isTarget(self){ try { return self && self.name === STORE; } catch(e){ return false; } }
    IDBObjectStore.prototype.put = function(){ const r = origPut.apply(this, arguments); if(isTarget(this)) schedulePush(); return r; };
    IDBObjectStore.prototype.add = function(){ const r = origAdd.apply(this, arguments); if(isTarget(this)) schedulePush(); return r; };
    IDBObjectStore.prototype.delete = function(){ const r = origDelete.apply(this, arguments); if(isTarget(this)) schedulePush(); return r; };
  }

  async function start(){
    hookIDB();
    const ok = await initialSync();
    if(!ok) return false;
    ready = true;
    setTimeout(pushLocalChanges, 2000);
    setInterval(pollRemote, POLL_MS);
    setInterval(pushLocalChanges, 15000);
    console.log('[cc-sync] ready');
    return true;
  }

  window.__ccSyncReady = start().catch((e)=>{ console.warn('[cc-sync] start failed', e); return true; });
})();
