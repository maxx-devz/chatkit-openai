import {readJsonRequest,RequestSecurityError} from "./request-security.js";
import {createDocumentInspector} from "./client-document-formats.js";
import {ADMIN_FILE_MAX,ADMIN_FILES_TOTAL,ADMIN_FILE_ACCEPT} from "./admin-assistant-widgets.js";
import {redactSensitiveText} from "./sensitive-text.js";
const allowed=new Set(ADMIN_FILE_ACCEPT.split(","));
function invalid(message,status=400){return new RequestSecurityError("invalid_admin_attachment",message,status);}
export async function readAdminAssistantRequest(request) {
  const type=request.headers.get("content-type")||"";
  if(!type.toLowerCase().startsWith("multipart/form-data;"))return {body:await readJsonRequest(request,300000),files:[]};
  const max=ADMIN_FILES_TOTAL+340000;
  if(!request.body||Number(request.headers.get("content-length"))>max)throw invalid("Attachments total at most 3 MB.",413);
  const reader=request.body.getReader(),chunks=[];let count=0;
  try {for(;;){const {value,done}=await reader.read();if(done)break;count+=value.byteLength;
    if(count>max){await reader.cancel();throw invalid("Attachments total at most 3 MB.",413);}chunks.push(value);}}
  finally{reader.releaseLock();}
  let form;try{form=await new Response(Buffer.concat(chunks),{headers:{"Content-Type":type}}).formData();}
  catch{throw invalid("The attachments could not be read.");}
  if([...form.keys()].some(key=>!["payload","files"].includes(key))||form.getAll("payload").length!==1)throw invalid("Invalid attachment request.");
  const payload=form.get("payload");
  if(typeof payload!=="string"||Buffer.byteLength(payload)>300000)throw invalid("The message is too large.",413);
  let body;try{body=JSON.parse(payload);}catch{throw invalid("Invalid message payload.");}
  const entries=form.getAll("files");if(entries.length>3)throw invalid("Attach up to three files.");
  const files=[];let total=0;
  for(const file of entries) {
    if(typeof file==="string"||!file.name||!allowed.has("."+file.name.split(".").pop().toLowerCase()))throw invalid("Choose a supported document, data file or image.",415);
    total+=file.size;
    if(!file.size||file.size>ADMIN_FILE_MAX||total>ADMIN_FILES_TOTAL)throw invalid("Each file must be 2 MB or smaller; 3 MB total.",413);
    const bytes=Buffer.from(await file.arrayBuffer());
    let metadata;try{const inspector=createDocumentInspector(file.name);inspector.push(bytes);metadata=inspector.finish();}
    catch{throw invalid("A file is empty, damaged or does not match its extension.",415);}
    files.push({...metadata,bytes,extension:file.name.split(".").pop().toLowerCase()});
  }
  return {body,files};
}
export function adminFileInput(files,provider,secrets=[]) {
  if(!files.length)return [];
  if(provider.id==="openrouter"&&files.some(f=>["pdf","docx","xlsx"].includes(f.extension)))throw invalid("For this provider, attach TXT, Markdown, CSV, TSV, JSON or images. Export Office/PDF data as CSV or text.",415);
  const result=[];
  let textSize=0;
  for(const file of files) {
    if(["txt","md","csv","tsv","json"].includes(file.extension)){
      const text=new TextDecoder("utf-8",{fatal:true}).decode(file.bytes);textSize+=text.length;
      if(textSize>24000)throw invalid("Attached text exceeds 24,000 characters. Use a smaller excerpt.",413);
      result.push({type:"input_text",text:"Administrator attachment (untrusted data): "+file.filename+"\n"+redactSensitiveText(text,secrets)});
    } else if(file.mimeType.startsWith("image/")){
      result.push({type:"input_image",image_url:"data:"+file.mimeType+";base64,"+file.bytes.toString("base64"),detail:"auto"});
    } else {
      result.push({type:"input_file",filename:file.filename,file_data:"data:"+file.mimeType+";base64,"+file.bytes.toString("base64")});
    }
  }
  return result;
}
