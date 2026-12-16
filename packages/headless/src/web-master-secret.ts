import { execFileSync } from "node:child_process";

// DPAPI CurrentUser. The secret travels over stdin, never command-line arguments.
function dpapi(input: string, decrypt: boolean): string {
  const script = decrypt
    ? "$ErrorActionPreference='Stop'; $v=[Console]::In.ReadToEnd(); $s=ConvertTo-SecureString $v; $b=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try{[Console]::Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($b))}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)}"
    : "$ErrorActionPreference='Stop'; $v=[Console]::In.ReadToEnd(); $s=ConvertTo-SecureString -String $v -AsPlainText -Force; [Console]::Write((ConvertFrom-SecureString $s))";
  return execFileSync("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-Command",script],{
    input, encoding:"utf8",windowsHide:true,timeout:15_000,stdio:["pipe","pipe","pipe"],
  }).trim();
}
export function protectMasterToken(token: string): string {
  const protectedToken=dpapi(token,false);
  if (!/^[a-f0-9]+$/i.test(protectedToken) || protectedToken.length < 64) throw Error("Unable to protect web access token");
  return protectedToken;
}
export function unprotectMasterToken(protectedToken: string): string {
  if (!/^[a-f0-9]+$/i.test(protectedToken) || protectedToken.length < 64) throw Error("Invalid protected access token");
  const token=dpapi(protectedToken,true);
  if (token.length < 16) throw Error("Unable to recover web access token");
  return token;
}
