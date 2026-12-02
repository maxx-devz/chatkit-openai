import "server-only";
import {createDocumentInspector,documentFileFormat} from "./client-document-formats.js";
import {privateStorageConfig} from "./client-document-storage-provider.js";
import {assertDocumentStoragePath} from "./client-document-storage-path.js";
import {adminFileInput} from "./admin-assistant-files.js";
import {redactSensitiveText} from "./sensitive-text.js";
const MAX_BYTES=2*1024*1024;
export async function readAdminStoredDocumentBytes(row,{signal,fetcher=fetch,config=privateStorageConfig()}={}){
 assertDocumentStoragePath(String(row.client_id),row.id,row.object_path);
 if(row.storage_origin!==config.origin||row.bucket!==config.bucket||Number(row.size_bytes)>MAX_BYTES)throw Error("File scope or size changed");
 const url=config.origin+"/storage/v1/object/"+encodeURIComponent(config.bucket)+"/"+row.object_path.split("/").map(encodeURIComponent).join("/");
 const response=await fetcher(url,{method:"GET",redirect:"error",cache:"no-store",signal:signal?AbortSignal.any([signal,AbortSignal.timeout(8000)]):AbortSignal.timeout(8000),
 headers:{apikey:config.key,...(config.key.startsWith("eyJ")?{Authorization:"Bearer "+config.key}:{})}});
 if(!response.ok||!response.body)throw Error("File unavailable");
 const reader=response.body.getReader(),chunks=[];let size=0;
 try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>MAX_BYTES)throw Error("File too large");chunks.push(Buffer.from(part.value));}}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
 if(size!==Number(row.size_bytes))throw Error("File size changed");
 return Buffer.concat(chunks);
}
// AOC-admin route authorization and the live registered client binding must precede this call.
export async function readAdminClientDocument(db,client,command,{provider,signal,secrets=[],getStorage=readAdminStoredDocumentBytes}={}){
 const kind=command.path,id=command.query,offset=command.offset||0;
 if(!["library","upload","storage"].includes(kind)||typeof id!=="string"||!id||id.length>180)return {result:{available:false,message:"Use a returned document record ID and its storageKind."}};
 let row;
 if(kind==="library")row=(await db.query("SELECT id,title,filename,mime_type,extracted_text,CASE WHEN octet_length(content)<=2097152 THEN content END AS content,updated_at FROM portal_client_library WHERE client_id=$1 AND id=$2",[client.id,id])).rows[0];
 else if(kind==="upload")row=(await db.query("SELECT id,title,filename,mime_type,CASE WHEN octet_length(content)<=2097152 THEN content END AS content,updated_at FROM portal_client_document_files WHERE client_id=$1 AND id=$2 AND archived_at IS NULL",[client.id,id])).rows[0];
 else row=(await db.query("SELECT id,client_id,title,filename,mime_type,size_bytes,storage_origin,bucket,object_path,updated_at FROM portal_client_document_objects WHERE client_id=$1 AND id=$2 AND state='ready' AND archived_at IS NULL",[client.id,id])).rows[0];
 if(!row)return {result:{available:false,message:"This file is not available in the registered client workspace."}};
 const meta={id:row.id,title:row.title,filename:row.filename,updatedAt:row.updated_at,source:"Saved client document",storageKind:kind};
 let text=row.extracted_text||"";
 if(!text){
  const bytes=kind==="storage"?await getStorage(row,{signal}):row.content;
  if(!bytes?.length||bytes.length>MAX_BYTES)return {result:{...meta,available:false,message:"Read files up to 2 MB. Attach an approved excerpt of this larger or unavailable file."}};
  const format=documentFileFormat(row.filename),inspector=createDocumentInspector(row.filename);inspector.push(bytes);const inspected=inspector.finish();
  if(format.kind==="text")text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  else{
   const file={...inspected,extension:format.extension,bytes:Buffer.from(bytes)};
   try{
    const parts=adminFileInput([file],provider||{id:"openai"},secrets);
    return {result:{...meta,available:true,providerFileInputAttached:true,notice:"File bytes were retrieved for this client and attached to the next model turn as untrusted reference data."},parts};
   }catch{return {result:{...meta,available:false,message:"This provider cannot read this saved file format. Export it as text/CSV or attach a compatible format."}};}
  }
 }
 const selected=redactSensitiveText(text.slice(offset,offset+6000),secrets);
 return {result:{...meta,available:true,text:selected,offset,hasMore:offset+6000<text.length,nextOffset:offset+6000<text.length?offset+6000:null,notice:"A saved text excerpt, not proof that the entire file has been read."}};
}
