import test from "node:test";
import assert from "node:assert/strict";
import {readAdminClientDocument,readAdminStoredDocumentBytes} from "../lib/admin-client-documents.js";
test("saved document queries enforce the registered client and redact text excerpts",async()=>{
 const queries=[],client={id:"1"};
 const db={query:async(sql,args)=>{queries.push({sql,args});return {rows:args[0]==="1"?[{id:"file1",filename:"brief.txt",title:"Brief",content:Buffer.from("Project brief\npassword: synthetic-secret\nUse the verified menu.")}]:[]};}};
 const value=await readAdminClientDocument(db,client,{path:"upload",query:"file1",offset:0});
 assert.equal(value.result.available,true);assert.ok(!value.result.text.includes("synthetic-secret"));
 assert.deepEqual(queries[0].args,["1","file1"]);assert.ok(queries[0].sql.includes("archived_at IS NULL"));
 const missing=await readAdminClientDocument(db,{id:"2"},{path:"upload",query:"file1",offset:0});
 assert.equal(missing.result.available,false);
});
test("saved images become server-side model input; provider-incompatible files remain unavailable",async()=>{
 // Valid minimal PNG inspector signature; the inspector requires its IEND marker.
 const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(20),Buffer.from("IEND"),Buffer.alloc(4)]);
 const db={query:async()=>({rows:[{id:"image1",filename:"fixture.png",title:"Screenshot",content:png}]})};
 const image=await readAdminClientDocument(db,{id:"1"},{path:"upload",query:"image1"},{provider:{id:"openai"}});
 assert.equal(image.result.providerFileInputAttached,true);assert.equal(image.parts[0].type,"input_image");
 assert.ok(!JSON.stringify(image.result).includes("base64"));
 const pdfDb={query:async()=>({rows:[{id:"pdf1",filename:"fixture.pdf",title:"Reference",content:Buffer.from("%PDF-1.7\nfixture\n%%EOF")}]})};
 const pdf=await readAdminClientDocument(pdfDb,{id:"1"},{path:"upload",query:"pdf1"},{provider:{id:"openrouter"}});
 assert.equal(pdf.result.available,false);assert.match(pdf.result.message,/provider/);
});
test("private storage reads validate client object scope, configured origin, size and redirect policy",async()=>{
 const row={client_id:"1",id:"00000000-0000-4000-8000-000000000001",object_path:"clients/1/00000000-0000-4000-8000-000000000001/brief.txt",storage_origin:"https://fixture.supabase.co",bucket:"private-docs",size_bytes:5};
 const config={origin:row.storage_origin,bucket:row.bucket,key:"synthetic-service-key"};
 let called=0;
 const fetcher=async(url,options)=>{called++;assert.equal(options.method,"GET");assert.equal(options.redirect,"error");assert.ok(url.startsWith(config.origin+"/storage/v1/object/private-docs/clients/1/"));assert.equal(options.headers.apikey,config.key);return new Response("brief");};
 assert.equal((await readAdminStoredDocumentBytes(row,{config,fetcher})).toString(),"brief");
 await assert.rejects(readAdminStoredDocumentBytes({...row,client_id:"2"},{config,fetcher}));
 await assert.rejects(readAdminStoredDocumentBytes({...row,storage_origin:"https://other.invalid"},{config,fetcher}));
 assert.equal(called,1);
});
