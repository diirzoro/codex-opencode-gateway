import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";

const source=readFileSync(new URL("./pi-central.mjs",import.meta.url),"utf8");
function section(start,end){
  const a=source.indexOf(start),b=source.indexOf(end,a);
  assert.ok(a>=0&&b>a,"Tool policy source anchors must exist");
  return source.slice(a,b);
}
const allow=section("const LIVE_GATEWAY_ORIGIN=","const PROJECT_TOOL_NAMES=");
const guard=section("    const toolAllowed=name=>","    const attachmentContext=");
function policy(origin,role,agent={}){
  let hook;
  const context={scope:{origin,account:{role}},agent,pi:{on(type,callback){assert.equal(type,"tool_call");hook=callback;}}};
  vm.runInNewContext(allow+guard+"\nbudgetGuard(pi);",context);
  return name=>hook({toolName:name});
}
const live="https://opencode-gateway.codes";
test("LIVE regular accounts can call every approved project tool",()=>{
  const check=policy(live,"user");
  for(const name of ["read","write","edit","delete","grep","find","ls","todo","project_preview"])
    assert.equal(check(name),undefined,name);
});
test("LIVE cannot use shell or unknown tools",()=>{
  const check=policy(live,"user");
  for(const name of ["bash","powershell","unknown","sudo"])
    assert.equal(check(name)?.block,true,name);
});
test("guest scope remains restricted",()=>{
  const check=policy(live,"guest");
  for(const name of ["read","write","edit","project_preview"])assert.equal(check(name),undefined,name);
  for(const name of ["delete","grep","find","ls","todo","bash"])assert.equal(check(name)?.block,true,name);
});
test("budget analysis remains read-only",()=>{
  const check=policy(live,"user",{budgetStage:"analysis"});
  assert.equal(check("read"),undefined);
  for(const name of ["write","edit","delete","grep","project_preview"])assert.equal(check(name)?.block,true,name);
});
test("approved budget execution retains its scoped tool policy",()=>{
  const check=policy(live,"user",{budgetWritePaths:new Set(["src/main.tsx"])});
  for(const name of ["read","write","edit","project_preview"])assert.equal(check(name),undefined,name);
  for(const name of ["delete","grep","bash","todo"])assert.equal(check(name)?.block,true,name);
});
test("TEST ordinary tool policy remains unchanged",()=>{
  const check=policy("https://test.opencode-gateway.codes","user");
  assert.equal(check("read"),undefined);
  assert.equal(check("bash"),undefined);
});
