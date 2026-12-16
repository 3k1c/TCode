import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync, unlinkSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { generateRegistrationOptions, generateAuthenticationOptions, verifyRegistrationResponse, verifyAuthenticationResponse, type RegistrationResponseJSON, type AuthenticationResponseJSON } from "@simplewebauthn/server";

const COOKIE = "tcode_device";
const MAX_AGE = 400 * 24 * 60 * 60; // Browser limit, not a server-side expiration.
const TOUCH_INTERVAL = 15 * 60_000;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
type Passkey = { id:string; publicKey:string; counter:number; rpID:string; transports?:string[] };
type Device = { id: string; digest: string; label: string; createdAt: number; lastSeen: number; passkey?:Passkey };
type Ceremony = { kind:"register"|"login"; challenge:string; origin:string; rpID:string; expires:number; deviceId?:string; deviceDigest?:string };
type Transport = { secure: boolean; origin: string };
type Store = { version: 1; masterDigest: string; devices: Device[] };

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[c]!));
}
function deviceLabel(ua: string): string {
  const os = /Android/i.test(ua) ? "Android" : /iPhone/i.test(ua) ? "iPhone" : /iPad/i.test(ua) ? "iPad" : /Windows/i.test(ua) ? "Windows" : /Macintosh/i.test(ua) ? "Mac" : /Linux/i.test(ua) ? "Linux" : "其他裝置";
  const browser = /Edg(?:A|iOS)?\//i.test(ua) ? "Edge" : /Firefox|FxiOS/i.test(ua) ? "Firefox" : /Chrome|CriOS/i.test(ua) ? "Chrome" : /Safari/i.test(ua) ? "Safari" : "瀏覽器";
  return os + " · " + browser;
}
function cookieValue(req: IncomingMessage): string | null {
  for (const p of (req.headers.cookie ?? "").split(";")) {
    const [key, ...value] = p.trim().split("=");
    if (key === COOKIE) return value.join("=");
  }
  return null;
}
function cookieHeader(value: string, secure: boolean, clear = false): string {
  return COOKIE + "=" + value + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + (clear ? "0" : MAX_AGE) + (secure ? "; Secure" : "");
}
function page(res: ServerResponse, title: string, content: string, status = 200): void {
  const html = '<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>TCode · '+escapeHtml(title)+'</title><style>'+ ":root{color-scheme:light;--bg:#fff;--surface:#f4f4f5;--ink:#18181b;--muted:#71717a;--line:#e4e4e7;--on:#fff;--danger:#b42318;--ok:#087443}@media(prefers-color-scheme:dark){:root{color-scheme:dark;--bg:#000;--surface:#19191d;--ink:#e6e6ea;--muted:#a1a1aa;--line:#38383f;--on:#000;--danger:#f87171;--ok:#6ee7a8}}:root[data-theme=dark]{color-scheme:dark;--bg:#000;--surface:#19191d;--ink:#e6e6ea;--muted:#a1a1aa;--line:#38383f;--on:#000;--danger:#f87171;--ok:#6ee7a8}:root[data-theme=light]{color-scheme:light;--bg:#fff;--surface:#f4f4f5;--ink:#18181b;--muted:#71717a;--line:#e4e4e7;--on:#fff;--danger:#b42318;--ok:#087443}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.5 system-ui,-apple-system,sans-serif}main{width:100%;max-width:760px;margin:auto;padding:0 16px 36px}header{display:flex;align-items:center;gap:8px;min-height:52px;margin-bottom:12px}header a{width:44px;height:44px;display:grid;place-items:center;text-decoration:none;border-radius:8px}header a:hover{background:var(--surface)}header span{font-weight:600;font-size:14px}h1{font-size:22px;line-height:1.3;margin:0 0 5px;font-weight:650}h2{font-size:12px;font-weight:600;color:var(--muted);margin:0 0 8px}p{margin:5px 0;color:var(--muted);font-size:13px;overflow-wrap:anywhere}section{margin:22px 0 0}label{font-size:13px;font-weight:500;display:block;margin:14px 0 7px}input:not([type=hidden]){width:100%;min-height:44px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:var(--ink);padding:10px 12px;font:16px system-ui}button,a.action{min-height:44px;padding:10px 12px;border-radius:8px;border:1px solid var(--line);background:transparent;color:var(--ink);font:14px system-ui;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;max-width:100%}button:hover,a.action:hover{background:var(--surface)}button:disabled{opacity:.45;cursor:not-allowed}button.primary{background:var(--ink);color:var(--on);border-color:var(--ink);font-weight:600;width:100%;margin-top:12px}button.danger{color:var(--danger)}article{display:flex;align-items:center;gap:12px;justify-content:space-between;padding:12px 0;border-bottom:1px solid var(--line)}article div{min-width:0}article form{flex-shrink:0}article strong{display:block;overflow-wrap:anywhere;font-size:14px;font-weight:600}small{display:block;color:var(--muted);font-size:12px;line-height:1.6}.tag{font-size:12px;color:var(--muted);font-weight:400}.state{color:var(--ok);font-size:12px;font-weight:600}.error{color:var(--danger)}.actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}form{margin:0}.eyebrow{font-size:12px;font-weight:600;color:var(--muted);margin-top:36px}a{color:var(--ink)}.panel{padding:16px;border:1px solid var(--line);border-radius:12px;background:var(--surface)}.panel strong{font-size:15px}.panel button:not(.primary){background:var(--bg)}.current{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.current strong{flex:1}.current .state{white-space:nowrap}.login{max-width:400px;margin:0 auto}.login hr{border:0;border-top:1px solid var(--line);margin:20px 0 8px}#passkey-status:empty{display:none}#passkey-status{min-height:20px}button:focus-visible,a:focus-visible,input:focus-visible{outline:2px solid var(--ink);outline-offset:2px}@media(min-width:641px){main{padding:0 16px 44px}header{margin-bottom:24px}.panel{max-width:520px}section{margin-top:26px}}" +'</style><script src="/tcode-passkey.js" defer></script></head><body><main>'+content+'</main></body></html>';
  res.writeHead(status, { "content-type":"text/html; charset=utf-8", "cache-control":"no-store", "referrer-policy":"same-origin", "x-content-type-options":"nosniff", "content-security-policy":"default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" });
  res.end(html);
}
function redirect(res: ServerResponse, location: string, cookie?: string): void {
  res.writeHead(303, { location, "cache-control":"no-store", "referrer-policy":"same-origin", ...(cookie ? {"set-cookie":cookie} : {}) });
  res.end();
}
async function form(req: IncomingMessage): Promise<URLSearchParams> {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers["content-type"] ?? "")) throw Error("Invalid content type");
  const parts: Buffer[] = []; let bytes = 0;
  for await (const part of req) {
    const chunk = Buffer.from(part); bytes += chunk.length;
    if (bytes > 2048) throw Error("Request too large");
    parts.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(parts).toString("utf8"));
}

export class WebDeviceAuth {
  private devices: Map<string, Device> = new Map();
  private readonly masterDigest: string;
  private failures: number[] = [];
  private ceremonies = new Map<string,Ceremony>();
  constructor(private readonly file: string, master: string, private readonly onRevoke: (id: string) => void) {
    this.masterDigest = hash(master);
    if (!existsSync(file)) return;
    const stored = JSON.parse(readFileSync(file,"utf8")) as Store;
    if (stored.version !== 1 || !Array.isArray(stored.devices)) throw Error("Invalid device authorization store");
    if (stored.masterDigest !== this.masterDigest) { this.save(); return; }
    for (const d of stored.devices) {
      if (typeof d.id !== "string" || !/^[a-f0-9-]{36}$/.test(d.id) || typeof d.digest !== "string" || !/^[a-f0-9]{64}$/.test(d.digest) || typeof d.label !== "string" || !Number.isFinite(d.createdAt) || !Number.isFinite(d.lastSeen) || this.devices.has(d.id)) throw Error("Invalid device authorization record");
if (d.passkey && (typeof d.passkey.id !== "string" || typeof d.passkey.publicKey !== "string" || typeof d.passkey.rpID !== "string" || !Number.isSafeInteger(d.passkey.counter) || d.passkey.counter<0)) throw Error("Invalid passkey record");
      this.devices.set(d.id,d);
    }
  }
  private save(): void {
    const tmp = this.file + "." + randomUUID() + ".tmp";
    try {
      writeFileSync(tmp, JSON.stringify({ version:1,masterDigest:this.masterDigest,devices:[...this.devices.values()] },null,2), { encoding:"utf8",mode:0o600,flag:"wx" });
      renameSync(tmp,this.file);
    } finally { try { unlinkSync(tmp); } catch {} }
  }
  private matches(master: string): boolean {
    return timingSafeEqual(Buffer.from(hash(master),"hex"),Buffer.from(this.masterDigest,"hex"));
  }
  authenticate(req: IncomingMessage): Device | null {
    const token = cookieValue(req);
    if (!token || !/^[a-f0-9-]{36}\.[A-Za-z0-9_-]{43}$/.test(token)) return null;
    const device = this.devices.get(token.slice(0,36));
    return device && timingSafeEqual(Buffer.from(hash(token),"hex"),Buffer.from(device.digest,"hex")) ? device : null;
  }
  active(id: string): boolean { return this.devices.has(id); }
  touch(id: string): void {
    const d = this.devices.get(id); if (!d || Date.now()-d.lastSeen < TOUCH_INTERVAL) return;
    const previous = d.lastSeen; d.lastSeen = Date.now();
    try { this.save(); } catch { d.lastSeen = previous; } // Metadata failure must not grant access.
  }
  renew(req: IncomingMessage,res: ServerResponse,transport: Transport): void {
    const d=this.authenticate(req); const token=cookieValue(req);
    if (d && token) { this.touch(d.id); res.setHeader("set-cookie",cookieHeader(token,transport.secure)); }
  }
  private issue(req: IncomingMessage): string {
    if (this.devices.size >= 1000) throw Error("Too many authorized devices");
    const id=randomUUID(), token=id+"."+randomBytes(32).toString("base64url"), now=Date.now();
    this.devices.set(id,{id,digest:hash(token),label:deviceLabel(req.headers["user-agent"]??""),createdAt:now,lastSeen:now});
    try { this.save(); } catch(e) { this.devices.delete(id); throw e; }
    return token;
  }
  revoke(ids: string[]): void {
    const removed: Device[]=[];
    for (const id of ids) { const d=this.devices.get(id); if(d){removed.push(d);this.devices.delete(id);} }
    try { this.save(); } catch(e) { for (const d of removed) this.devices.set(d.id,d); throw e; }
    for (const d of removed) this.onRevoke(d.id);
  }
  revokeAll(): void { this.revoke([...this.devices.keys()]); }
  private recover(req:IncomingMessage, device:Device, nextCounter:number):string {
    const token=device.id+"."+randomBytes(32).toString("base64url");
    const previous={...device};
    const updated={...device,digest:hash(token),label:deviceLabel(req.headers["user-agent"]??""),lastSeen:Date.now(),passkey:{...device.passkey!,counter:nextCounter}};
    this.devices.set(device.id,updated);
    try{this.save()}catch(e){this.devices.set(device.id,previous);throw e;}
    this.onRevoke(device.id);return token;
  }
  private rateLimited():boolean {this.failures=this.failures.filter(x=>Date.now()-x<60_000);return this.failures.length>=10;}
  private rememberCeremony(ceremony:Ceremony):string {
    for(const [id,c] of this.ceremonies) if(c.expires<=Date.now())this.ceremonies.delete(id);
    if(this.ceremonies.size>=128)throw Error("Too many pending ceremonies");
    const id=randomBytes(32).toString("base64url");this.ceremonies.set(id,ceremony);return id;
  }
  private async passkeyRequest(req:IncomingMessage,res:ServerResponse,url:URL,transport:Transport):Promise<void>{
    const reply=(status:number,value:unknown)=>{res.writeHead(status,{"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"}).end(JSON.stringify(value));};
    const rpID=new URL(transport.origin).hostname;
    if(req.method!=="POST" || req.headers.origin!==transport.origin || req.headers["x-tcode-auth"]!=="1" || !/^application\/json(?:;|$)/i.test(req.headers["content-type"]??"") || (!transport.secure && rpID!=="localhost")){reply(403,{error:"需要安全的同源連線。"});return;}
    if(this.rateLimited()){reply(429,{error:"嘗試過多，請稍後再試。"});return;}
    const chunks:Buffer[]=[];let size=0;
    for await(const part of req){const chunk=Buffer.from(part);size+=chunk.length;if(size>64*1024){reply(413,{error:"要求過大。"});return;}chunks.push(chunk);}
    const data=JSON.parse(Buffer.concat(chunks).toString("utf8")) as {master?:unknown;ceremony?:unknown;credential?:unknown};
    const registering=url.pathname.startsWith("/api/passkey/register/");
    const kind=registering?"register":"login";
    const device=this.authenticate(req);
    if(registering&&!device){reply(401,{error:"請先登入。"});return;}
    if(url.pathname.endsWith("/options")){
      if(registering){
        if(typeof data.master!=="string"||data.master.length>256||!this.matches(data.master)){this.failures.push(Date.now());reply(401,{error:"口令不正確。"});return;}
        if(device!.passkey){reply(409,{error:"此裝置已有 Passkey。"});return;}
        const options=await generateRegistrationOptions({rpName:"TCode",rpID,userName:"TCode",userDisplayName:"TCode",userID:Buffer.from(device!.id,"utf8"),attestationType:"none",timeout:120_000,authenticatorSelection:{residentKey:"required",userVerification:"required"},excludeCredentials:[...this.devices.values()].filter(d=>d.passkey?.rpID===rpID).map(d=>({id:d.passkey!.id,transports:d.passkey!.transports}))});
        if(this.authenticate(req)?.digest!==device!.digest){reply(401,{error:"授權已撤銷。"});return;}
        const ceremony=this.rememberCeremony({kind,challenge:options.challenge,origin:transport.origin,rpID,expires:Date.now()+120_000,deviceId:device!.id,deviceDigest:device!.digest});reply(200,{options,ceremony});return;
      }
      const options=await generateAuthenticationOptions({rpID,timeout:120_000,userVerification:"required"});
      const ceremony=this.rememberCeremony({kind,challenge:options.challenge,origin:transport.origin,rpID,expires:Date.now()+120_000});reply(200,{options,ceremony});return;
    }
    if(typeof data.ceremony!=="string"||data.ceremony.length!==43){reply(400,{error:"驗證已逾時。"});return;}
    const ceremony=this.ceremonies.get(data.ceremony);this.ceremonies.delete(data.ceremony);
    if(!ceremony||ceremony.kind!==kind||ceremony.expires<=Date.now()||ceremony.origin!==transport.origin||ceremony.rpID!==rpID){reply(400,{error:"驗證已逾時或已使用。"});return;}
    try{
      if(registering){
        if(device!.id!==ceremony.deviceId||device!.digest!==ceremony.deviceDigest||device!.passkey)throw Error("Invalid registration session");
        const response=data.credential as RegistrationResponseJSON;
        const result=await verifyRegistrationResponse({response,expectedChallenge:ceremony.challenge,expectedOrigin:ceremony.origin,expectedRPID:rpID,requireUserVerification:true});
        const current=this.authenticate(req);
        if(!result.verified||!result.registrationInfo||!current||current.digest!==ceremony.deviceDigest||current.passkey)throw Error("Registration rejected");
        const credential=result.registrationInfo.credential;
        if([...this.devices.values()].some(d=>d.passkey?.id===credential.id))throw Error("Duplicate credential");
        current.passkey={id:credential.id,publicKey:Buffer.from(credential.publicKey).toString("base64url"),counter:credential.counter,rpID,transports:credential.transports};
        try{this.save()}catch(e){delete current.passkey;throw e;}
        reply(200,{ok:true});return;
      }
      const response=data.credential as AuthenticationResponseJSON;
      const target=[...this.devices.values()].find(d=>d.passkey?.id===response?.id&&d.passkey?.rpID===rpID);
      if(!target?.passkey)throw Error("Unknown credential");
      if(response.response.userHandle && response.response.userHandle!==Buffer.from(target.id,"utf8").toString("base64url"))throw Error("Invalid user handle");
      const previousCounter=target.passkey.counter,previousDigest=target.digest;
      const result=await verifyAuthenticationResponse({response,expectedChallenge:ceremony.challenge,expectedOrigin:ceremony.origin,expectedRPID:rpID,requireUserVerification:true,credential:{id:target.passkey.id,publicKey:Buffer.from(target.passkey.publicKey,"base64url"),counter:previousCounter,transports:target.passkey.transports}});
      const current=this.devices.get(target.id);
      if(!result.verified||!current?.passkey||current.passkey.id!==target.passkey.id||current.passkey.counter!==previousCounter||current.digest!==previousDigest)throw Error("Authentication rejected");
      const token=this.recover(req,current,result.authenticationInfo.newCounter);
      res.setHeader("set-cookie",cookieHeader(token,transport.secure));reply(200,{ok:true});
    }catch{this.failures.push(Date.now());reply(401,{error:"Passkey 驗證失敗，請重試或使用存取口令。"});}
  }
  loginPage(res: ServerResponse, error = "", status = 200): void {
    page(res,"登入",'<div class="login"><div class="eyebrow">TCode</div><h1>登入 TCode</h1><p>選擇登入方式。</p><section><button class="primary" type="button" data-passkey="login">使用 Passkey 登入</button><p>指紋、Face ID、Windows Hello PIN 或手機驗證。</p><p id="passkey-status" role="status"></p><hr><form method="post" action="/login"><label for="password">存取口令</label><input id="password" type="password" name="token" autocomplete="current-password" required maxlength="256">'+(error?'<p class="error" role="alert">'+escapeHtml(error)+'</p>':"")+'<button class="primary" type="submit">使用口令登入</button></form></section><p>登入後保持裝置授權，直至你登出或撤銷授權。</p></div>',status);
  }
  private devicesPage(req: IncomingMessage,res: ServerResponse,transport: Transport,d: Device): void {
    this.renew(req,res,transport);
    const date=(ms:number)=>new Date(ms).toLocaleString("zh-Hant",{dateStyle:"medium",timeStyle:"short"});
    const dates=(device:Device)=>'<small>登入：'+escapeHtml(date(device.createdAt))+'</small><small>最近使用：'+escapeHtml(date(device.lastSeen))+'</small>';
    const revokeForm=(id:string,label:string,message:string)=>'<form method="post" action="/devices/revoke" data-confirm="'+escapeHtml(message)+'"><input type="hidden" name="id" value="'+escapeHtml(id)+'"><button class="danger" type="submit">'+escapeHtml(label)+'</button></form>';
    const others=[...this.devices.values()].filter(x=>x.id!==d.id).sort((a,b)=>b.lastSeen-a.lastSeen);
    const rows=others.map(device=>'<article><div><strong>'+escapeHtml(device.label)+'</strong><small>'+(device.passkey?'已登記 Passkey':'口令授權')+'</small>'+dates(device)+'</div>'+revokeForm(device.id,"登出","登出此裝置？這也會撤銷該裝置的 Passkey。")+'</article>').join("");
    const back='<header><a href="/?settings=general" aria-label="返回設定"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/><path d="M9 12h12"/></svg></a><span>設定</span></header>';
    const passkey=d.passkey?'<div class="panel"><div class="current"><strong>Passkey 已登記</strong><span class="state">已啟用</span></div><p>清除 Cookie 後仍可使用 Passkey 登入。同步的 Passkey 重新登入會取代原連線。</p><p>如需更換 Passkey，請登出此裝置後重新登入及登記。</p></div>':'<div class="panel"><div class="current"><strong>登記 Passkey</strong><span class="tag">未設定</span></div><p>使用指紋、Face ID 或 Windows Hello PIN 登入。</p><label for="passkey-master">確認存取口令</label><input id="passkey-master" type="password" autocomplete="current-password" maxlength="256"><button class="primary" type="button" data-passkey="register">登記 Passkey</button><p id="passkey-status" role="status"></p></div>';
    page(res,"Passkey 與登入裝置",back+'<h1>Passkey 與登入裝置</h1><section><h2>Passkey</h2>'+passkey+'</section><section><h2>此裝置</h2><article><div><strong>'+escapeHtml(d.label)+'</strong><small class="state">目前使用中</small>'+dates(d)+'</div>'+revokeForm(d.id,"登出","登出目前裝置？將撤銷此裝置的 Passkey，並需要重新登入。")+'</article></section><section><h2>其他登入裝置（'+others.length+'）</h2>'+(rows||'<p>沒有其他已授權的裝置。</p>')+(others.length?'<div class="actions">'+revokeForm("others","登出所有其他裝置","確定登出所有其他裝置？這會同時撤銷其 Passkey。")+'</div>':"")+'<p>登出會立即撤銷裝置授權及其 Passkey。</p></section>');
  }
  handle(req: IncomingMessage,res: ServerResponse,url: URL,transport: Transport): boolean {
    const path=url.pathname;
    if (["/api/passkey/register/options","/api/passkey/register/verify","/api/passkey/login/options","/api/passkey/login/verify"].includes(path)) {
      void this.passkeyRequest(req,res,url,transport).catch(()=>{if(!res.headersSent&&!res.destroyed)res.writeHead(400,{"content-type":"application/json","cache-control":"no-store"}).end(JSON.stringify({error:"要求無效或驗證逾時。"}));});
      return true;
    }
    if (!["/login","/devices","/devices/revoke"].includes(path)) return false;
    const d=this.authenticate(req);
    if (req.method==="GET" && path==="/login") { if(d) redirect(res,"/"); else this.loginPage(res); return true; }
    if (req.method==="GET" && path==="/devices") { if(!d) redirect(res,"/login"); else this.devicesPage(req,res,transport,d); return true; }
    if (req.method!=="POST" || path==="/devices") {res.writeHead(405,{"cache-control":"no-store"}).end();return true;}
    if (req.headers.origin !== transport.origin) {res.writeHead(403,{"cache-control":"no-store"}).end();return true;}
    if (path==="/devices/revoke" && !d) {res.writeHead(401,{"cache-control":"no-store"}).end();return true;}
    void form(req).then(data=>{
      if (path==="/login") {
        const now=Date.now();this.failures=this.failures.filter(x=>now-x<60_000);
        if(this.failures.length>=10){res.setHeader("retry-after","60");this.loginPage(res,"登入嘗試過多，請稍後再試。",429);return;}
        if (!this.matches(data.get("token")??"")) {this.failures.push(now);this.loginPage(res,"口令不正確。",401);return;}
        const existing=this.authenticate(req);
        if(existing){this.renew(req,res,transport);redirect(res,"/");return;}
        const token=this.issue(req);
        // Expire the previous shared-cookie format without accepting it.
        res.setHeader("set-cookie",[cookieHeader(token,transport.secure), "tcode_access_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"+(transport.secure?"; Secure":"")]);
        redirect(res,"/");
      } else {
        const current=this.authenticate(req);if(!current){res.writeHead(401,{"cache-control":"no-store"}).end();return;}
        const id=data.get("id");
        if(id==="others") this.revoke([...this.devices.keys()].filter(x=>x!==current.id));
        else if(id && this.devices.has(id)) this.revoke([id]);
        else {res.writeHead(400,{"cache-control":"no-store"}).end();return;}
        redirect(res,id===current.id?"/login":"/devices",id===current.id?cookieHeader("",transport.secure,true):undefined);
      }
    }).catch(()=>{if(!res.headersSent&&!res.destroyed)page(res,"操作失敗",'<h1>操作失敗</h1><p>未能完成安全授權，請重試。</p><a href="/">返回 TCode</a>',500);});
    return true;
  }
}

/** Only trust proxy HTTPS headers on the loopback listener. */
export function deviceTransport(req: IncomingMessage,allowedHosts: Set<string>): Transport | null {
  try {
    const host=new URL("http://"+req.headers.host);
    if (!allowedHosts.has(host.hostname.toLowerCase()) || host.username || host.password || host.pathname!=="/" || host.search || host.hash) return null;
    const loopback=["127.0.0.1","::1","::ffff:127.0.0.1"].includes(req.socket.remoteAddress??"");
    const local=["127.0.0.1","localhost","[::1]"].includes(host.hostname.toLowerCase());
    const forwarded=req.headers["x-forwarded-proto"];
    if(loopback && forwarded==="https") return { secure:true,origin:"https://"+host.host };
    if(loopback && local) return {secure:false,origin:"http://"+host.host};
    return null;
  } catch { return null; }
}
