import { readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const assets = (await readdir("dist/assets")).map((x) => "assets/" + x);
const files = [
  "index.html",
  "manifest.webmanifest",
  "icon-192.png",
  "icon-512.png",
  ...assets,
];
const hash = createHash("sha256")
  .update(files.join())
  .digest("hex")
  .slice(0, 12);
await writeFile(
  "dist/sw.js",
  `const root=self.registration.scope, prefix='hiro:'+root+':', cache=prefix+'${hash}';
const urls=${JSON.stringify(files)}.map(x=>new URL(x,root).href);
self.addEventListener('install',e=>e.waitUntil(caches.open(cache).then(c=>c.addAll(urls))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k.startsWith(prefix)&&k!==cache).map(k=>caches.delete(k))))));
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||r.headers.has('Authorization'))return;
if(r.mode==='navigate'&&r.url.startsWith(root)){e.respondWith(fetch(r).catch(()=>caches.open(cache).then(c=>c.match(urls[0]))));return}
if(urls.includes(r.url))e.respondWith(caches.open(cache).then(async c=>(await c.match(r))||fetch(r)))});
`,
);
