import {load} from "cheerio";
import robotsParser from "robots-parser";
import {publicGet} from "./website-insights/public-http.js";
import {sameWebsite,crawlUrl} from "./website-insights/policy.js";
import {normalizeApprovedWebsiteUrl} from "./client-website.js";
import {redactSensitiveText} from "./sensitive-text.js";
const cache=new Map(),TTL=5*60_000;
const clean=(value,max=800)=>String(value||"").replace(/\s+/g," ").trim().slice(0,max);
const sourceRecordId=/^(?:lib_[0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[1-9]\d{0,14})$/i;
export function redactAdminSource(value,secrets=[],key=""){
 // Public record IDs returned by scoped SQL must remain usable by a later read.
 // This exception applies only to the exact structural key and known ID formats,
 // never to prose, arbitrary opaque tokens, URLs or a known credential value.
 if(typeof value==="string"){
  if(key==="id"&&sourceRecordId.test(value)&&!secrets.some(secret=>typeof secret==="string"&&secret.length>=8&&value.includes(secret)))return value;
  return redactSensitiveText(value,secrets);
 }
 if(Array.isArray(value))return value.map(item=>redactAdminSource(item,secrets));
 if(value&&typeof value==="object")return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,redactAdminSource(item,secrets,key)]));
 return value;
}
export function parseAdminWebsite(response,root,secrets=[]){
  if(response.status!==200||!/text\/html|application\/xhtml\+xml/i.test(response.headers?.["content-type"]||""))
    return {available:false,code:"website_unreadable",message:"The website did not return readable HTML. Do not invent its content."};
  const $=load(response.text);
  $("script,style,noscript,template,iframe,object,form input,textarea").remove();
  $("p,li,section,div,h1,h2,h3,header,nav,main").append(" ");$("br").replaceWith("\n");
  const header=$('header,[role="banner"],#header,#site-header').first();
  const navs=header.length?header.find('nav,[role="navigation"]'):$('nav,[role="navigation"]');
  const area=navs.length?navs:header;
  const navigation=[],headerLinks=[],seen=new Set();
  function links(area,items,max){
    area.find("a[href]").each((_,el)=>{
      const label=clean($(el).text()||$(el).attr("aria-label"),100);
      let url;try{url=new URL($(el).attr("href"),response.url).href;}catch{return;}
      if(!label||!sameWebsite(url,root))return;
      const key=label.toLowerCase()+"|"+url;if(seen.has(key))return;seen.add(key);
      if(items.length<max)items.push({label,url,primary:$(el).parents("li").length<=1&&!$(el).parents('[class*="subMenu"],[class*="submenu"],[class*="sub-menu"],[class*="folder-content"]').length});
    });
  }
  links(area,navigation,45);seen.clear();if(header.length)links(header,headerLinks,60);
  const result={available:true,source:"Public website HTML",url:response.url,fetchedAt:new Date().toISOString(),
    title:clean($("title").text(),250),description:clean($('meta[name="description"]').attr("content"),700),
    headings:$("h1,h2").slice(0,12).map((_,el)=>clean($(el).text(),180)).get(),
    navigation,primaryNavigation:navigation.filter(item=>item.primary),headerLinks,headerText:clean(header.text(),3500),
    text:clean(($("main").first().length?$("main").first():$("body")).text(),6500),
    limitations:"Server-returned HTML only; scripts are not executed. Not a screenshot or proof of interactions. Redesign styling is proposed; preserve verified menu labels and business facts."};
  return redactAdminSource(result,secrets);
}
export async function readAdminWebsite(root,{path="/",signal,get=publicGet,secrets=[],now=Date.now(),useCache=true}={}){
  let normalized,url;
  try{normalized=normalizeApprovedWebsiteUrl(root);url=crawlUrl(new URL(path,normalized).href,normalized);if(!url)throw Error();}
  catch{return {available:false,code:"website_not_approved",message:"Choose a public page on this client's registered HTTPS website."};}
  const stored=cache.get(url);if(useCache&&stored?.expires>now)return redactAdminSource({...stored.value,cached:true},secrets);
  const bounded=signal?AbortSignal.any([signal,AbortSignal.timeout(11000)]):AbortSignal.timeout(11000);
  try{
    let robots=null;
    try{const response=await get(new URL("/robots.txt",normalized).href,{root:normalized,signal:bounded,maxBytes:100000,timeout:3500});
      if(response.status===200)robots=robotsParser(new URL("/robots.txt",normalized).href,response.text);
      else if([401,403,429].includes(response.status)||response.status>=500)return {available:false,code:"website_access_unavailable",message:"Website access rules could not be verified. No website content was assumed."};
    }catch(error){if(bounded.aborted)throw error;return {available:false,code:"website_access_unavailable",message:"Website access rules could not be checked. Retry or attach an approved screenshot."};}
    const allowed=href=>robots?.isAllowed(href,"AOCWebsiteInsights")!==false;
    if(!allowed(url))return {available:false,code:"website_robots_excluded",message:"This website excludes automated reading of this page. Attach an approved screenshot or menu list."};
    const response=await get(url,{root:normalized,signal:bounded,maxBytes:1_000_000,timeout:7000,allowed});
    const value=parseAdminWebsite(response,normalized,secrets);
    if(value.available&&useCache){cache.set(url,{expires:now+TTL,value});while(cache.size>30)cache.delete(cache.keys().next().value);}
    return value;
  }catch{return {available:false,code:"website_read_unavailable",message:"The registered website could not be read. Do not invent menus, services or products. Attach a screenshot or retry."};}
}
export function websitePreviewIssue(output,evidence,query){
  if(output.kind!=="html"||!evidence?.available||!/\b(?:header|menus?|navigation|navbar)\b/i.test(query))return "";
  const $=load(output.content.html),text=clean($("body").text(),150000).toLowerCase();
  const missing=[...new Set((evidence.primaryNavigation?.length?evidence.primaryNavigation:evidence.navigation).map(item=>item.label))].filter(label=>!text.includes(label.toLowerCase()));
  return missing.length?"The preview omitted verified website navigation: "+missing.slice(0,8).join(", ")+". No unverified design was displayed.":"";
}
