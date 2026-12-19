// Enable only after deployment and a successful live check.
function installPhotoBrief(endpoint) {
  const url = new URL(endpoint);
  if (url.protocol !== "https:" || !url.host.endsWith(".workers.dev") || url.pathname !== "/brief") throw Error("Unexpected endpoint");
  const root=document.createElement("section");
  root.className="spot-compare-card";
  root.innerHTML='<button type="button" class="btn-tool primary" style="min-height:46px;font-size:17px">AI 分析目前機位</button><p style="font-size:16px;line-height:1.6;white-space:pre-wrap" role="status"></p><small>按下才傳送逐時預報、整點、海拔與天體角度至 Cloudflare，不含地名與座標。AI 僅供參考。</small>';
  document.getElementById("readRank").before(root);
  const button=root.querySelector("button"), output=root.querySelector("p");
  let generation=0,controller;
  window.resetPhotoBrief=()=>{generation++;controller?.abort();output.textContent="";button.disabled=false};
  button.onclick=async()=>{
    const {spot,date,clock}=planner, hour=Number(clock.slice(0,2));
    const stamp=date+"T"+clock.slice(0,2)+":00";
    const w=currentWxData,i=w?.time?.indexOf(stamp)??-1;
    const dt=new Date(stamp+":00+08:00"),pos=fn=>fn(spot.lat,spot.lon,dt);
    const moon=pos(getMoonPosition);
    const wx=k=>w?.[k]?.[i];
    const data={hour,low:wx("cloud_cover_low"),mid:wx("cloud_cover_mid"),high:wx("cloud_cover_high"),
      rain:wx("precipitation_probability"),wind:wx("wind_speed_10m"),sun:pos(getSunPosition).alt,
      moon:moon.alt,illumination:moon.illum,galaxy:pos(getGalacticCenterPosition).alt};
    if(i<0||![...Object.values(data),wx("temperature_2m"),wx("dew_point_2m")].every(Number.isFinite)){
      output.textContent="這個時段資料不足，未送出分析。";return;
    }
    data.spread=wx("temperature_2m")-wx("dew_point_2m");
    data.altitude=Number.isFinite(spot.elev)?Math.round(spot.elev):null;
    const ticket=++generation;
    controller=new AbortController();
    const request=controller,timer=setTimeout(()=>request.abort(),18000);
    button.disabled=true;output.textContent="正在分析這個時段…";
    try{
      const response=await fetch(url,{method:"POST",credentials:"omit",referrerPolicy:"no-referrer",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:request.signal});
      if(!response.ok)throw Error();
      const {text}=await response.json();
      if(typeof text!=="string"||!text.trim())throw Error();
      if(ticket===generation)output.textContent=spot.label+" · "+stamp.replace("T"," ")+" 台灣時間\n"+text;
    }catch{
      if(ticket===generation)output.textContent="AI 暫時無法使用，請參考原本的氣象資料與條件分數。";
    }finally{clearTimeout(timer);if(ticket===generation)button.disabled=false}
  };
}
