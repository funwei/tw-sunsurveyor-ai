const origin = "https://funwei.github.io";
const limits = {hour:[0,23],low:[0,100],mid:[0,100],high:[0,100],rain:[0,100],wind:[0,500],sun:[-90,90],moon:[-90,90],illumination:[0,100],galaxy:[-90,90],spread:[-10,90],altitude:[-500,9000]};
export default {
 async fetch(req,env) {
  if (req.headers.get("Origin") !== origin || new URL(req.url).pathname !== "/brief") return new Response(null,{status:403});
  const headers = {"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":"POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type","Cache-Control":"no-store"};
  const reply=(status,body={})=>Response.json(body,{status,headers});
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers});
  if(req.method!=="POST" || !req.headers.get("Content-Type")?.startsWith("application/json")) return reply(405);
  const size=Number(req.headers.get("Content-Length"));
  if(!size || size>1024) return reply(413);
  const data=await req.json().catch(()=>null);
  if(!data || Object.keys(data).length!==Object.keys(limits).length) return reply(400);
  const input={};
  for(const [k,[min,max]] of Object.entries(limits)){
   const n=data[k];
   if(k==="altitude" && n===null){input[k]=null;continue}
   if(!Number.isFinite(n)||n<min||n>max) return reply(400);
   input[k]=Math.round(n*10)/10;
  }
  try{
   const key=new Request(origin+"/tw-sunsurveyor/brief-v4?"+new URLSearchParams(input));
   const cached=await caches.default.match(key);
   if(cached) return reply(200,await cached.json());
   const {success}=await env.LIMIT.limit({key:req.headers.get("CF-Connecting-IP")||"unknown"});
   if(!success) return reply(429);
   const themes={wait:"暫緩出發，先看最新雲況"};
   if(input.sun>=-6)themes.landscape="一般風景，可留意雲層變化";
   if(Math.abs(input.sun)<=8)themes.twilight="晨昏光景，需確認地平線雲層";
   if(input.sun<=-18 && input.galaxy>0 && input.moon<=0)themes.galaxy="可評估銀河拍攝，仍需確認雲況及光害";
   if(input.sun<=-18)themes.night="可評估夜景拍攝";
   if(input.altitude!==null && input.altitude>=600 && input.low>=45)themes.sea="可觀察雲海條件，需確認雲底與逆溫";
   const factors={cloud:`低雲 ${input.low}%、中雲 ${input.mid}%、高雲 ${input.high}%`,rain:`降雨機率 ${input.rain}%`,wind:`風速 ${input.wind} km/h`,moisture:`露點差 ${input.spread}°C`};
   if(input.moon>0)factors.moon=`月面照明 ${input.illumination}%，月亮仰角 ${input.moon}°`;
   const result=await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast",{
    messages:[{role:"system",content:"You are a Taiwan landscape photography advisor. Select the most appropriate theme and the most important limiting factor using only the provided allowed keys and weather values. Prefer wait when conditions are unfavorable. Output only JSON: {\"theme\":\"allowed theme key\",\"factor\":\"allowed factor key\"}. No other content."},
    {role:"user",content:JSON.stringify({input,themes,factors})}],max_tokens:120,temperature:0.1,response_format:{type:"json_schema",json_schema:{type:"object",properties:{theme:{type:"string",enum:Object.keys(themes)},factor:{type:"string",enum:Object.keys(factors)}},required:["theme","factor"],additionalProperties:false}}
   });
   let choice;
   try{choice=typeof result?.response==="object"?result.response:JSON.parse(result?.response?.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,""))}catch{return reply(502)}
   if(!Object.hasOwn(themes,choice?.theme)||!Object.hasOwn(factors,choice?.factor))return reply(502);
   const facts=input.sun>=0?"白天，無法觀測銀河":input.sun>-18?"晨昏暮光，天空尚未完全黑暗":input.galaxy<=0?"銀心在地平線下":input.moon>0?"月亮在地平線上":"銀心在地平線上、月亮在地平線下";
   const body={version:2,text:`AI 建議｜${themes[choice.theme]}。\n優先留意｜${factors[choice.factor]}。\n天文條件｜${facts}。\n請出發前確認即時雲圖、現場能見度及安全。`};
   await caches.default.put(key,Response.json(body,{headers:{"Cache-Control":"public,max-age=1800"}})).catch(()=>{});
   return reply(200,body);
  }catch{return reply(503)}
 }
};