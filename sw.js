const CACHE='family-budget-pwa-v9';
const ASSETS=['./','./index.html','./family.html','./manifest.webmanifest','./family.webmanifest','./icon-192.png','./icon-512.png'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS)));self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))));self.clients.claim()});
self.addEventListener('fetch',e=>{
 if(e.request.method!=='GET'||new URL(e.request.url).origin!==self.location.origin)return;
 if(e.request.mode==='navigate'){
  const u=new URL(e.request.url);
  const family=u.pathname.endsWith('/family.html');
  const fallback=family?'./family.html':'./index.html';
  e.respondWith(fetch(e.request,{cache:'no-store'}).then(res=>{
   if(res.ok){const copy=res.clone();e.waitUntil(caches.open(CACHE).then(c=>c.put(fallback,copy)))}
   return res;
  }).catch(()=>caches.match(fallback).then(r=>r||Response.error())));
  return;
 }
 e.respondWith(caches.match(e.request).then(c=>c||fetch(e.request)));
});
