import {createHmac,timingSafeEqual} from "node:crypto";
const PURPOSE="aoc-hubstaff-read-v1\n";
export function signHubstaffRead(body,secret,timestamp=Math.floor(Date.now()/1000)) {
  if(typeof secret!=="string"||secret.length<32)throw new Error("Backend secret is not configured.");
  const date=String(timestamp);
  return {"x-aoc-tool-timestamp":date,"x-aoc-tool-signature":createHmac("sha256",secret).update(PURPOSE+date+"\n").update(body).digest("hex")};
}
export function verifyHubstaffRead(body,headers,secret,now=Date.now()) {
  const timestamp=headers.get("x-aoc-tool-timestamp")||"",signature=headers.get("x-aoc-tool-signature")||"";
  if(typeof secret!=="string"||secret.length<32||!/^\d{1,12}$/.test(timestamp)||!/^([a-f0-9]{64})$/.test(signature)
    ||Math.abs(now/1000-Number(timestamp))>60)return false;
  return timingSafeEqual(Buffer.from(signHubstaffRead(body,secret,Number(timestamp))["x-aoc-tool-signature"],"hex"),Buffer.from(signature,"hex"));
}
export function readCommand(input) {
  const fail=()=>{throw Object.assign(new Error("Use a supported project read and valid date/filter values."),{status:400});};
  if(!input||typeof input!=="object"||Array.isArray(input))fail();
  const allowed=["clientId","userId","projectUrl","operation","start","stop","taskId","offset","includePeople"];
  if(Object.keys(input).some(key=>!allowed.includes(key)))fail();
  const id=value=>typeof value==="string"&&/^[1-9]\d{0,14}$/.test(value)&&Number.isSafeInteger(Number(value));
  if(!id(input.clientId)||!id(input.userId)||typeof input.projectUrl!=="string"||input.projectUrl.length>300)fail();
  if(!["overview","task","daily_time","time_blocks","budget_history"].includes(input.operation))fail();
  const offset=input.offset??0;if(!Number.isSafeInteger(offset)||offset<0||offset>10000)fail();
  if(input.taskId!=null&&input.taskId!==""&&!id(input.taskId))fail();
  if(input.operation==="task"&&!id(input.taskId))fail();
  if(input.includePeople!=null&&typeof input.includePeople!=="boolean")fail();
  if(input.includePeople===true&&input.operation!=="daily_time")fail();
  const dates={};
  if(["daily_time","time_blocks","budget_history"].includes(input.operation)) {
    for(const key of ["start","stop"]) {
      const value=input[key];
      if(typeof value!=="string"||!/^20\d{2}-\d{2}-\d{2}$/.test(value))fail();
      const parsed=new Date(value+"T00:00:00Z");
      if(!Number.isFinite(parsed.valueOf())||parsed.toISOString().slice(0,10)!==value)fail();
      dates[key]=value;
    }
    const days=(Date.parse(dates.stop)-Date.parse(dates.start))/86400000+1;
    if(days<1||days>(input.operation==="time_blocks"?31:366))fail();
  }
  return {...input,...dates,taskId:input.taskId||"",offset,includePeople:input.includePeople===true};
}
