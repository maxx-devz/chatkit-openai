import {test,mock} from 'node:test';import assert from 'node:assert/strict';
let adminAllowed=true,internal=false,known=true,authExternalId='aoc-test';const events=[];
mock.module('../../lib/database.js',{namedExports:{databasePool:{query:async()=>({rows:known?[{id:'1',external_id:authExternalId,display_name:'Synthetic Operator'}]:[]})}}});
mock.module('../../lib/admin-data.js',{namedExports:{resolveAdminContext:async()=>{if(!adminAllowed)throw Error('not admin');return {admin:{id:'1',name:'Synthetic Operator'}};}}});
mock.module('../../lib/internal-user-access.js',{namedExports:{assertNotInternalUser:async()=>{if(internal)throw Error('Internal only');}}});
mock.module('../../lib/admin-operation-store.js',{namedExports:{appendAdminOperation:async(_db,event)=>events.push(event)}});
const {auditAdminAuthentication}=await import('../../lib/admin-auth-audit.js');
const req=(path='sign-in/username')=>new Request('http://portal.test/api/auth/'+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({username:'synthetic',password:'SECRET-PASSWORD'})});
test('AOC sign-in audit confirms Better Auth identity and never records credentials or session token',async()=>{
 events.length=0;const response=await auditAdminAuthentication(req(),async()=>Response.json({user:{id:'aoc-test'},token:'SECRET-TOKEN'}));assert.equal(response.status,200);assert.equal(events.length,1);assert.equal(events[0].actor.id,'1');assert.equal(events[0].outcome,'succeeded');assert.ok(!JSON.stringify(events).includes('SECRET'));
});
test('Failed login is an unverified attempt, never an action attributed to the account owner; pending MFA is not a completed login',async()=>{
 events.length=0;await auditAdminAuthentication(req(),async()=>Response.json({error:'Rejected'},{status:401}));assert.equal(events[0].actor,null);assert.equal(events[0].outcome,'denied');assert.equal(events[0].details.target_admin_id,'1');
 events.length=0;await auditAdminAuthentication(req(),async()=>Response.json({twoFactorRedirect:true}));assert.equal(events[0].actor,null);assert.equal(events[0].outcome,'info');
});
test('Client and Internal authentication retain independent behavior and do not enter AOC admin logs',async()=>{
 events.length=0;known=false;await auditAdminAuthentication(req(),async()=>Response.json({ok:true}));assert.equal(events.length,0);known=true;internal=true;await auditAdminAuthentication(req(),async()=>Response.json({ok:true}));assert.equal(events.length,0);internal=false;
 adminAllowed=false;await auditAdminAuthentication(req('sign-out'),async()=>Response.json({ok:true}));assert.equal(events.length,0);adminAllowed=true;
});
test('Sign-out audit is attributed only after the existing active AOC admin check',async()=>{
 events.length=0;await auditAdminAuthentication(req('sign-out'),async()=>Response.json({ok:true}));assert.equal(events[0].operation,'admin.auth.sign_out');assert.equal(events[0].actor.id,'1');assert.equal(events[0].outcome,'succeeded');
});


test('Audit bypass never invokes a throwing authentication handler twice',async()=>{
 for(const headers of [{},{'content-length':'5000'}]){
  events.length=0;let calls=0;
  const request=new Request('http://portal.test/api/auth/sign-in/username',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({username:42,password:'SECRET-PASSWORD'})});
  const originalError=new TypeError('synthetic authentication failure');
  await assert.rejects(auditAdminAuthentication(request,()=>{calls++;throw originalError;}),error=>error===originalError);
  assert.equal(calls,1,'An observer must never replay authentication after its handler throws.');
  assert.equal(events.length,0);
 }
});

test('Real NextRequest sign-in bodies reach authentication intact and session cookies survive auditing',async()=>{
 const {NextRequest}=await import('next/server.js');
 for(const path of ['sign-in/username','sign-in/email']){
  events.length=0;let calls=0;
  const input={username:'synthetic',email:'synthetic@example.test',password:'SECRET-PASSWORD',rememberMe:false};
  const request=new NextRequest('http://portal.test/api/auth/'+path,{method:'POST',headers:{'content-type':'application/json',origin:'http://portal.test',cookie:'prelogin=synthetic'},body:JSON.stringify(input)});
  const response=await auditAdminAuthentication(request,async incoming=>{
   calls++;assert.deepEqual(await incoming.json(),input);
   assert.equal(incoming.url,request.url);assert.equal(incoming.method,'POST');
   assert.equal(incoming.headers.get('origin'),'http://portal.test');
   assert.equal(incoming.headers.get('cookie'),'prelogin=synthetic');
   const headers=new Headers();headers.append('set-cookie','session=SECRET-COOKIE; HttpOnly; Path=/');headers.append('set-cookie','session_data=SECRET-DATA; HttpOnly; Path=/');
   return Response.json({user:{id:'aoc-test'},token:'SECRET-TOKEN'},{headers});
  });
  assert.equal(calls,1);assert.equal(response.status,200);
  assert.equal((await response.json()).token,'SECRET-TOKEN');
  assert.deepEqual(response.headers.getSetCookie(),['session=SECRET-COOKIE; HttpOnly; Path=/','session_data=SECRET-DATA; HttpOnly; Path=/']);
  assert.ok(response.headers.has('x-aoc-audit-reference'));
  assert.equal(events.length,1);assert.equal(events[0].outcome,'succeeded');
  assert.ok(!JSON.stringify(events).includes('SECRET'));
 }
});

test('Malformed JSON and non-admin login preserve the authentication response and consume the body once',async()=>{
 for(const body of ['{invalid',JSON.stringify({username:'synthetic',password:'SECRET-PASSWORD'})]){
  events.length=0;known=false;let calls=0;
  try{
   const request=new Request('http://portal.test/api/auth/sign-in/username',{method:'POST',headers:{'content-type':'application/json'},body});
   const response=await auditAdminAuthentication(request,async incoming=>{calls++;assert.equal(await incoming.text(),body);return Response.json({code:'AUTH_REJECTED'},{status:400});});
   assert.equal(calls,1);assert.equal(response.status,400);assert.equal(events.length,0);
  }finally{known=true;}
 }
});


test('Actual Better Auth HTTP sign-in issues usable sessions through the audit observer',async()=>{
 const {betterAuth}=await import('better-auth');
 const {memoryAdapter}=await import('better-auth/adapters/memory');
 const {username}=await import('better-auth/plugins');
 const {toNextJsHandler,nextCookies}=await import('better-auth/next-js');
 const {randomBytes}=await import('node:crypto');
 const origin='http://portal.test',password=randomBytes(24).toString('base64url');
 const auth=betterAuth({baseURL:origin,secret:randomBytes(32).toString('hex'),database:memoryAdapter({user:[],account:[],session:[],verification:[]}),emailAndPassword:{enabled:true},rateLimit:{enabled:false},plugins:[username(),nextCookies()],logger:{disabled:true}});
 const created=await auth.api.signUpEmail({body:{username:'synthetic',email:'synthetic@example.test',name:'Synthetic Operator',password}});
 const handler=toNextJsHandler(auth).POST;
 authExternalId=created.user.id;
 try{
  for(const path of ['username','email']){
   events.length=0;
   const body=path==='username'?{username:'synthetic',password}:{email:'synthetic@example.test',password};
   const request=new Request(origin+'/api/auth/sign-in/'+path,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify(body)});
   const response=await auditAdminAuthentication(request,handler);
   assert.equal(response.status,200);assert.equal(events[0].outcome,'succeeded');
   const cookie=response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
   assert.ok(cookie);
   const session=await auth.api.getSession({headers:new Headers({cookie})});
   assert.equal(session.user.id,created.user.id);
   assert.ok(!JSON.stringify(events).includes(password));
   const logout=await auditAdminAuthentication(new Request(origin+'/api/auth/sign-out',{method:'POST',headers:{'content-type':'application/json',origin,cookie},body:'{}'}),handler);
   assert.equal(logout.status,200);
   assert.equal(await auth.api.getSession({headers:new Headers({cookie})}),null);
  }
 }finally{authExternalId='aoc-test';}
});
