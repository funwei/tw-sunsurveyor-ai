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
   const key=new Request(origin+"/tw-sunsurveyor/brief-v1?"+new URLSearchParams(input));
   const cached=await caches.default.match(key);
   if(cached) return reply(200,await cached.json());
   const {success}=await env.LIMIT.limit({key:req.headers.get("CF-Connecting-IP")||"unknown"});
   if(!success) return reply(429);
   const result=await env.AI.run("@cf/meta/llama-3.3-70b-instruct-fp8-fast",{
    messages:[{role:"system",content:"你是台灣風景攝影顧問。只用所給單一時段預報，以繁體中文簡短說明適合拍什麼、主要限制與出發前要確認的事。最多三句，不用 Markdown。hour 為台灣整點，low/mid/high 是低中高雲百分比，rain 降雨機率%，wind 風速 km/h，sun/moon/galaxy 是太陽、月亮、銀心仰角，illumination 月面照明%，spread 露點差°C，altitude 海拔公尺或未知。月亮在地平線下不計月光。太陽高於負18度不推暗夜銀河，銀心低於地平線不可見。不可推論其他時段、即時現場或光害，不可自創數字、出景機率或地名。"},
    {role:"user",content:JSON.stringify(input)}],max_tokens:300,temperature:0.15
   });
   const text=result?.response?.trim();
   if(!text || !/[一-鿿]/.test(text)) return reply(502);
   const body={text:text.slice(0,480)};
   await caches.default.put(key,Response.json(body,{headers:{"Cache-Control":"public,max-age=1800"}})).catch(()=>{});
   return reply(200,body);
  }catch{return reply(503)}
 }
};