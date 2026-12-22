const CACHE='cookie-stitch-local-0.5.3';
const CACHE_PREFIX='cookie-stitch-local-',VERSION=CACHE.slice(CACHE_PREFIX.length);
const ASSETS=['./','index.html','style.css?v=0.5.3','i18n.mjs?v=0.5.3','app.mjs?v=0.5.3','stitch-input.mjs?v=0.5.3','progress.mjs?v=0.5.3','compact-progress.mjs?v=0.5.3','project-store.mjs?v=0.5.3','achievements.mjs?v=0.5.3','celebrations.mjs?v=0.5.3','collection.mjs?v=0.5.3','local-project.mjs?v=0.5.3','local-boot.mjs?v=0.5.3','diagnostics.mjs?v=0.5.3','pdf-import.mjs?v=0.5.3','skein-calculator.mjs?v=0.5.3','pdf-engine.mjs?v=0.5.3','pdf-worker.mjs?v=0.5.3','jbig2_nowasm_fallback.js','cookie-icon-32.png','cookie-icon-180.png','cookie-icon-192.png','cookie-icon-512.png','cookie-icon-maskable.png','manifest.webmanifest'];
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(cache=>{
 // Fetch fresh HTML even when the host previously cached the same URL.
 return cache.addAll(ASSETS.map(asset=>new Request(new URL(asset,self.location.href),{cache:'reload'})));
}).then(()=>self.skipWaiting())));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>{
 // Keep the preceding cache for versioned modules in tabs that are still open.
 const older=keys.filter(key=>key.startsWith(CACHE_PREFIX)&&key!==CACHE);
 return Promise.all(older.slice(0,-1).map(key=>caches.delete(key)));
}).then(()=>self.clients.claim())));
self.addEventListener('message',e=>{if(e.data?.type==='CHECK_OFFLINE')e.waitUntil(caches.open(CACHE).then(async c=>e.ports[0]?.postMessage({version:VERSION,ready:(await Promise.all(ASSETS.map(a=>c.match(a)))).every(Boolean)})));});
async function navigate(request){
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),3000);
 try{
  const response=await fetch(request,{signal:controller.signal});
  if(response.status>=500)throw Error('Host unavailable');
  return response;
 }catch{
  return (await (await caches.open(CACHE)).match('index.html'))||Response.error();
 }finally{clearTimeout(timer);}
}
self.addEventListener('fetch',e=>{
 const url=new URL(e.request.url);
 if(e.request.method!=='GET'||url.origin!==self.location.origin)return;
 if(e.request.mode==='navigate'){e.respondWith(navigate(e.request));return;}
 const version=url.searchParams.get('v');
 const cacheName=version?CACHE_PREFIX+version:CACHE;
 e.respondWith(caches.match(e.request,{cacheName}).then(cached=>cached||fetch(e.request)));
});
