import test,{after} from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import ts from "typescript";
import {betterAuth} from "better-auth";
import {memoryAdapter} from "better-auth/adapters/memory";
import {username} from "better-auth/plugins";
import {getURLFromRedirectError} from "next/dist/client/components/redirect.js";

// Execute the real server page with actual Better Auth sessions in an isolated
// memory adapter. Only Next's request headers and visual imports are fixtures.
const db={user:[],account:[],session:[],verification:[]};
const origin="http://login-fixture.test";
const fixtureAuth=betterAuth({baseURL:origin,secret:"isolated-login-fixture-secret-at-least-32-characters",
  database:memoryAdapter(db),emailAndPassword:{enabled:true},plugins:[username()],
  rateLimit:{enabled:false},logger:{disabled:true}});
const state={configured:true,headers:new Headers(),auth:fixtureAuth,headerReads:0};
const key="__aocLoginPageFixture";
globalThis[key]=state;after(()=>{delete globalThis[key];});
let source=await readFile(new URL("../app/login/page.js",import.meta.url),"utf8");
source=source.replace('import Image from "next/image";','const Image="img";')
  .replace('import { headers } from "next/headers";',`const headers=async()=>{globalThis.${key}.headerReads++;return globalThis.${key}.headers;};`)
  .replace('import { redirect } from "next/navigation";',`import {redirect} from ${JSON.stringify(import.meta.resolve("next/dist/client/components/redirect.js"))};`)
  .replace('import { auth, isPortalAuthConfigured } from "@/lib/auth";',`const auth={api:{getSession:input=>globalThis.${key}.auth.api.getSession(input)}};const isPortalAuthConfigured=()=>globalThis.${key}.configured;`)
  .replace('import LoginForm from "@/components/auth/login-form";','const LoginForm="fixture-login-form";')
  .replace('import aocLogo from "@/aoc-logo.png";','const aocLogo="fixture-logo";')
  .replace('import styles from "@/components/auth/login.module.css";','const styles={};');
let transformed=ts.transpileModule(source,{fileName:"login-page.jsx",compilerOptions:{
  jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;
transformed=transformed.replaceAll('"react/jsx-runtime"',JSON.stringify(import.meta.resolve("react/jsx-runtime")));
const {default:LoginPage}=await import("data:text/javascript;base64,"+Buffer.from(transformed).toString("base64"));
async function account(name) {
  const response=await fixtureAuth.api.signUpEmail({body:{username:"fixture_"+name,name:"Fixture "+name,
    email:name+"@example.invalid",password:"FixtureLoginOnly123!"},asResponse:true});
  assert.equal(response.status,200);
  const cookie=response.headers.getSetCookie().map(value=>value.split(";")[0]).join("; ");
  assert.ok(cookie);
  return cookie;
}
function setCookie(cookie="") {
  state.headers=new Headers(cookie?{cookie}:{});
  state.auth=fixtureAuth;state.configured=true;state.headerReads=0;
}
async function expectDashboard() {
  await assert.rejects(LoginPage({searchParams:Promise.resolve({next:"https://outside.invalid"})}),
    error=>getURLFromRedirectError(error)==="/");
}
test("verified client, administrator and internal sessions leave /login through the existing dashboard entry",async()=>{
  for(const role of ["client","administrator","internal"]) {
    setCookie(await account(role));await expectDashboard();assert.equal(state.headerReads,1);
  }
});
test("anonymous visitors still receive the login form",async()=>{
  setCookie();const page=await LoginPage();assert.equal(page.type,"main");
});
test("a forged session-cookie name is not enough to trigger a redirect",async()=>{
  setCookie("better-auth.session_token=not-a-valid-session");const page=await LoginPage();assert.equal(page.type,"main");
});
test("expired sessions return the login form rather than causing a redirect loop",async()=>{
  const cookie=await account("expired");
  const verified=await fixtureAuth.api.getSession({headers:new Headers({cookie})});
  const stored=db.session.find(row=>row.id===verified.session.id);
  assert.ok(stored);stored.expiresAt=new Date(Date.now()-60000);
  setCookie(cookie);assert.equal((await LoginPage()).type,"main");
});
test("revoked sessions do not redirect even when an old browser cookie remains",async()=>{
  const cookie=await account("revoked");
  await fixtureAuth.api.signOut({headers:new Headers({cookie}),asResponse:true});
  setCookie(cookie);assert.equal((await LoginPage()).type,"main");
});
test("an unconfigured installation retains the setup/login page without session I/O",async()=>{
  setCookie();state.configured=false;const page=await LoginPage();
  assert.equal(page.type,"main");assert.equal(state.headerReads,0);state.configured=true;
});
test("a session-store failure is not treated as a verified sign-in",async()=>{
  setCookie();const problem=new Error("Synthetic session-store failure");
  state.auth={api:{getSession:async()=>{throw problem;}}};
  try{await assert.rejects(LoginPage(),error=>error===problem);}finally{state.auth=fixtureAuth;}
});
