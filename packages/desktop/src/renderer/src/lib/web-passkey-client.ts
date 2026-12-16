import { startAuthentication, startRegistration } from "@simplewebauthn/browser";
try { const theme=sessionStorage.getItem("tcode-device-page-theme"); if(theme==="dark"||theme==="light")document.documentElement.dataset.theme=theme; } catch {}
for(const form of document.querySelectorAll<HTMLFormElement>("form[data-confirm]")) form.addEventListener("submit",event=>{if(!window.confirm(form.dataset.confirm||"確定登出？"))event.preventDefault();});
const status = document.getElementById("passkey-status");
async function post(path:string,data:unknown) {
  const response=await fetch(path,{method:"POST",credentials:"same-origin",cache:"no-store",headers:{"content-type":"application/json","x-tcode-auth":"1"},body:JSON.stringify(data)});
  if(!response.ok)throw Error((await response.json().catch(()=>({error:"操作失敗"}))).error || "操作失敗");
  return response.json();
}
for(const button of document.querySelectorAll<HTMLButtonElement>("[data-passkey]")){
  button.addEventListener("click",async()=>{
    const registering=button.dataset.passkey==="register";
    const input=document.getElementById("passkey-master") as HTMLInputElement|null;
    if(registering && !input?.value){if(status)status.textContent="請輸入原有存取口令。";input?.focus();return;}
    button.disabled=true;if(status)status.textContent="請按裝置提示完成驗證。";
    try {
      const path=registering?"/api/passkey/register":"/api/passkey/login";
      const {options,ceremony}=await post(path+"/options",registering?{master:input?.value}:{});
      if(input)input.value="";
      const credential=registering?await startRegistration({optionsJSON:options}):await startAuthentication({optionsJSON:options});
      await post(path+"/verify",{ceremony,credential});
      location.replace(registering?"/devices":"/");
    } catch(e) {
      if(status)status.textContent=e instanceof Error && e.name==="NotAllowedError"?"驗證已取消或逾時。請重試。":e instanceof Error?e.message:"驗證失敗，請使用原有口令。";
    } finally {button.disabled=false;if(input)input.value="";}
  });
}
