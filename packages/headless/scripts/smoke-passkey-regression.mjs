import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join,resolve } from "node:path";
const root=mkdtempSync(join(tmpdir(),"tcode-passkey-regression-"));
const token=randomBytes(24).toString("base64url"),base="http://127.0.0.1:12994";
const env={...process.env,HOME:root,USERPROFILE:root,TCODE_DATA_DIR:join(root,"data"),PI_CODING_AGENT_DIR:join(root,"agent"),TCODE_PORT:"12994",TCODE_SCOPE:"local",TCODE_PRINT_TOKEN:"0",TCODE_TOKEN:token,TCODE_URL:base,TCODE_SMOKE_LIGHT:"0"};
delete env.TCODE_APP_ROOT;delete env.TCODE_RENDERER_DIR;
let log="";
const child=spawn(process.execPath,[resolve("packages/headless/dist/server.mjs")],{env,stdio:["ignore","pipe","pipe"],windowsHide:true});
child.stdout.on("data",b=>log+=b);child.stderr.on("data",b=>log+=b);
try {
 let ready=false;
 for(let i=0;i<100;i++){if(child.exitCode!==null)throw Error("server stopped");try{if((await fetch(base+"/api/auth-check")).status===401){ready=true;break}}catch{}await new Promise(r=>setTimeout(r,200));}
 if(!ready)throw Error("startup timeout");
 const smoke=spawn(process.execPath,[resolve("packages/headless/dist/smoke.mjs")],{env,stdio:["ignore","pipe","pipe"],windowsHide:true});
 let output="";smoke.stdout.on("data",b=>{output+=b;process.stdout.write(String(b).replaceAll(token,"[redacted]"))});smoke.stderr.on("data",b=>{output+=b;process.stderr.write(String(b).replaceAll(token,"[redacted]"))});
 const exit=await new Promise((r,j)=>{const t=setTimeout(()=>{smoke.kill();j(Error("timeout"))},90000);smoke.on("close",c=>{clearTimeout(t);r(c)})});
 if(exit!==0)throw Error("smoke failed");
 console.log("REGRESSION_PASS");
}catch(e){console.error(e.message);console.error(log.replaceAll(token,"[redacted]").slice(-1800));process.exitCode=1}finally{if(child.exitCode===null)child.kill()}
