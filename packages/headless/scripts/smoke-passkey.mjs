import { spawn } from "node:child_process";
import { request } from "node:http";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { WebSocket } from "ws";
import assert from "node:assert/strict";
const root=mkdtempSync(join(tmpdir(),"tcode-passkey-test-"));
const data=join(root,"data"), agent=join(root,"agent");
const token=randomBytes(24).toString("base64url");
const base="http://localhost:12993";
const serverFile=resolve("packages/headless/dist/server.mjs");
const env={...process.env,HOME:root,USERPROFILE:root,TCODE_DATA_DIR:data,PI_CODING_AGENT_DIR:agent,TCODE_PORT:"12993",TCODE_SCOPE:"local",TCODE_PRINT_TOKEN:"0",TCODE_TOKEN:token,TCODE_BRIDGE_HOSTS:"tcode.kovami.app"};
delete env.TCODE_RENDERER_DIR;delete env.TCODE_APP_ROOT;
let child,browser,log="",count=0,rawSocket;
const delay=ms=>new Promise(r=>setTimeout(r,ms));
function pass(name,condition){assert(condition,name);count++;console.log("PASS "+name);}
async function start(first){const e={...env};if(!first)delete e.TCODE_TOKEN;log="";child=spawn(process.execPath,[serverFile],{env:e,stdio:["ignore","pipe","pipe"],windowsHide:true});child.stdout.on("data",b=>log+=b);child.stderr.on("data",b=>log+=b);for(let i=0;i<120;i++){if(child.exitCode!==null)throw Error("server exited");try{if((await fetch(base+"/api/auth-check")).status===401)return}catch{}await delay(200);}throw Error("server startup timeout");}
async function stop(){if(child&&child.exitCode===null){const c=child;const ended=new Promise(r=>c.once("exit",r));c.kill();await ended;}child=undefined;}
const check=async(cookie)=> (await fetch(base+"/api/auth-check",{headers:{cookie}})).status;
const getCookie=async(ctx)=>{const c=(await ctx.cookies()).find(x=>x.name==="tcode_device");return c?c.name+"="+c.value:""};
async function login(page){await page.goto(base+"/");await page.locator("#password").fill(token);await page.locator("form button[type=submit]").click();await page.waitForURL(base+"/");}
async function passkeyLogin(page){await page.goto(base+"/login");await page.locator('[data-passkey="login"]').click();await page.waitForURL(base+"/",{timeout:15000});}
try{
 await start(true);
 const cfg=JSON.parse(readFileSync(join(data,"web-access.json"),"utf8"));
 pass("DPAPI protected config, no plaintext",typeof cfg.tokenProtected==="string"&&!cfg.token&&!JSON.stringify(cfg).includes(token));
 pass("unauthenticated query token rejected",(await fetch(base+"/api/auth-check?token="+token)).status===401);
 pass("legacy shared cookie rejected",await check("tcode_access_token="+token)===401);
 const foreign=await fetch(base+"/login",{method:"POST",redirect:"manual",headers:{origin:"https://foreign.invalid","content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token})});
 pass("cross-origin password POST rejected",foreign.status===403);
 const fakeHttps=await new Promise((resolve,reject)=>{const body=new URLSearchParams({token}).toString(); const req=request({hostname:"127.0.0.1",port:12993,path:"/login",method:"POST",headers:{host:"tcode.kovami.app","x-forwarded-proto":"https",origin:"https://tcode.kovami.app","content-type":"application/x-www-form-urlencoded","content-length":Buffer.byteLength(body)}},res=>{res.resume();resolve({status:res.statusCode,cookie:res.headers["set-cookie"]?.[0]??""});});req.on("error",reject);req.end(body);});
 pass("HTTPS cookie Secure HttpOnly SameSite",fakeHttps.status===303&&/Secure/i.test(fakeHttps.cookie)&&/HttpOnly/i.test(fakeHttps.cookie)&&/SameSite=Lax/i.test(fakeHttps.cookie));
 browser=await chromium.launch({executablePath:"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",headless:true,args:["--disable-gpu"]});
 const ca=await browser.newContext({viewport:{width:390,height:844}}),cb=await browser.newContext({viewport:{width:1440,height:900}});
 const a=await ca.newPage(),b=await cb.newPage();a.setDefaultTimeout(15000);b.setDefaultTimeout(15000);
 for(const p of [a,b]){p.on("request",r=>{if(r.method()==="POST")void r.allHeaders().then(h=>console.log("POST path="+new URL(r.url()).pathname+" origin="+h.origin));});p.on("response",r=>{if(r.request().isNavigationRequest()||r.url().includes("/api/passkey/"))console.log("HTTP "+r.status()+" "+new URL(r.url()).pathname);});p.on("requestfailed",r=>console.log("REQUEST_FAILED "+new URL(r.url()).pathname+" "+r.failure()?.errorText));p.on("console",m=>{if(m.type()==="error")console.log("BROWSER_ERROR "+m.text());});}
 const cdp=await ca.newCDPSession(a);
 await cdp.send("WebAuthn.enable");
 const {authenticatorId}=await cdp.send("WebAuthn.addVirtualAuthenticator",{options:{protocol:"ctap2",transport:"internal",hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
 await login(a);await login(b);
 let cookieA=await getCookie(ca),cookieB=await getCookie(cb);
 pass("two different persistent device cookies",cookieA&&cookieB&&cookieA!==cookieB&&await check(cookieA)===204&&await check(cookieB)===204);
 pass("renderer loads after login",await a.locator("#root").count()===1);
 await a.goto(base+"/devices");
 await a.locator("#passkey-master").fill(token);
 await a.locator('[data-passkey="register"]').click();
 await a.waitForSelector("text=Passkey 已登記",{timeout:15000});
 const stored=JSON.parse(readFileSync(join(data,"web-devices.json"),"utf8"));
 const id=cookieA.split("=")[1].split(".")[0];
 const record=stored.devices.find(x=>x.id===id);
 pass("verified WebAuthn credential stored",!!record?.passkey?.publicKey&&record.passkey.rpID==="localhost"&&!JSON.stringify(stored).includes(cookieA.split("=")[1])&&!JSON.stringify(stored).includes(token));
 const credentials=await cdp.send("WebAuthn.getCredentials",{authenticatorId});
 pass("virtual authenticator created resident credential",credentials.credentials.length===1&&credentials.credentials[0].isResidentCredential);
 await ca.clearCookies();
 pass("cleared cookie forces login",(await a.goto(base+"/")).url().endsWith("/login"));
 let replay;
 a.on("request",r=>{if(r.url().endsWith("/api/passkey/login/verify"))replay=r.postData();});
 await passkeyLogin(a);
 const recovered=await getCookie(ca);
 pass("Passkey recovers after clearing cookies",recovered&&recovered!==cookieA&&await check(recovered)===204);
 pass("old cookie invalid after recovery",await check(cookieA)===401);
 pass("other device unaffected",await check(cookieB)===204);
 const replayResult=await fetch(base+"/api/passkey/login/verify",{method:"POST",headers:{origin:base,"content-type":"application/json","x-tcode-auth":"1"},body:replay});
 pass("one-time challenge rejects replay",replayResult.status===400);
 // Verify persistent sessions and passkey storage survive server restart.
 await stop();await start(false);
 pass("DPAPI restart preserves device authorization",await check(recovered)===204&&await check(cookieB)===204);
 await a.goto(base+"/devices");
 pass("Passkey registration survives restart",await a.locator("text=Passkey 已登記").count()===1);
 const sock=new WebSocket(base.replace("http","ws")+"/api/ws",{headers:{cookie:recovered,origin:base}});rawSocket=sock;
 await new Promise((r,j)=>{sock.once("open",r);sock.once("error",j);});
 const closeCode=new Promise((r,j)=>{const t=setTimeout(()=>j(Error("revoked WS not closed")),5000);sock.once("close",code=>{clearTimeout(t);r(code);});});
 await b.goto(base+"/devices");
 const revoke=await fetch(base+"/devices/revoke",{method:"POST",redirect:"manual",headers:{cookie:cookieB,origin:base,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({id})});
 pass("remote revoke immediately closes active WS",revoke.status===303&&await closeCode===4401);
 pass("revoked HTTP cookie fails, other device stays",await check(recovered)===401&&await check(cookieB)===204);
 await ca.clearCookies();await a.goto(base+"/login");
 await a.locator('[data-passkey="login"]').click();
 await a.waitForFunction(()=>document.querySelector("#passkey-status")?.textContent?.includes("驗證失敗"),{timeout:15000});
 pass("revoked Passkey cannot recover",!(await getCookie(ca)));
 const rest=JSON.parse(readFileSync(join(data,"web-devices.json"),"utf8"));
 pass("revoked public key deleted",!rest.devices.some(x=>x.id===id));
 const other=await fetch(base+"/devices/revoke",{method:"POST",redirect:"manual",headers:{cookie:cookieB,origin:base,"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({id:"others"})});
 pass("logout all other devices preserves current",other.status===303&&await check(cookieB)===204);
 const last=JSON.parse(readFileSync(join(data,"web-devices.json"),"utf8"));
 pass("only current authorized device remains",last.devices.length===1);
 console.log("PASSKEY_TESTS="+count);
}catch(e){console.error("TEST_FAILED "+String(e.message).replaceAll(token,"[redacted]"));console.error(log.replaceAll(token,"[redacted]").slice(-1800));process.exitCode=1;}finally{rawSocket?.terminate();await browser?.close();await stop();}
