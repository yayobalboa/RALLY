import {CONFIG,isConfigured} from "../config.js";

const SESSION_KEY="rally-session:"+CONFIG.scriptUrl;
const KEY="padel-liga-demo-v2";
const uuid=()=>crypto.randomUUID();
const EMPTY=()=>({players:[],groups:[],tournaments:[],rounds:[],matches:[]});
const localDate=()=>new Date().toLocaleDateString("en-CA");

function exampleData(){
  const ids=["roberto","joe","chino","yair","jaime","yusuke"].map(n=>"demo-"+n);
  const names=["Roberto","Joe","Chino","Yair","Jaime","Yusuke"];
  const groupId="demo-amigos",tournamentId="demo-torneo";
  const players=names.map((name,i)=>({id:ids[i],name,active:true}));
  const groups=[{id:groupId,name:"La reta de los amigos",memberIds:ids,organizers:[],active:true}];
  const tournaments=[{id:tournamentId,name:"Americano inaugural",date:localDate(),groupId,
    playerIds:ids,courts:1,format:"firstTo",target:3,minutes:15,tier:"social",generationMode:"variety",priority:"balanced",status:"finished",createdAt:new Date().toISOString()}];
  const samples=[[[0,2],[1,5],3,2],[[1,4],[2,3],3,0],[[0,4],[2,5],3,1],[[0,1],[3,5],3,2],[[1,3],[2,4],3,1],[[0,5],[3,4],3,2]];
  const rounds=[],matches=[];
  samples.forEach(([a,b,scoreA,scoreB],i)=>{
    const roundId="demo-round-"+(i+1),active=[...a,...b];
    rounds.push({id:roundId,number:i+1,tournamentId,rests:ids.filter((_,j)=>!active.includes(j))});
    matches.push({id:"demo-match-"+(i+1),tournamentId,roundId,roundNumber:i+1,court:1,
      teamA:a.map(j=>ids[j]),teamB:b.map(j=>ids[j]),scoreA,scoreB});
  });
  return {players,groups,tournaments,rounds,matches};
}

export class PadelStore {
  constructor(){
    this.demo=!isConfigured();
    this.data=EMPTY();
    this.idToken=null;
    this.session=null;
  }

  async initialize(){
    if(this.demo){
      try{this.data=JSON.parse(localStorage.getItem(KEY))||exampleData();}
      catch{this.data=exampleData();}
      this.session={owner:true,canEdit:true,email:"demo@local",groupIds:this.data.groups.map(g=>g.id)};
    }else {
      await Promise.all([this.refresh(),this.restoreSession()]);
    }
    return this.data;
  }

  async restoreSession(){
    let token;
    try{token=sessionStorage.getItem(SESSION_KEY);}catch{return;}
    if(!token)return;
    try{await this.login(token);}catch{this.logout();}
  }

  async refresh(){
    if(this.pendingRefresh)return this.pendingRefresh;
    this.pendingRefresh=this.fetchFeed().finally(()=>{this.pendingRefresh=null;});
    return this.pendingRefresh;
  }

  async fetchFeed(){
    if(this.demo)return this.data;
    // La lectura pública no necesita credenciales ni encabezados especiales.
    // Primero intentamos JSON por fetch; JSONP queda como respaldo.
    let fetchError;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);
    try{
      const url=new URL(CONFIG.scriptUrl);
      url.searchParams.set("t",String(Date.now()));
      const response=await fetch(url.toString(),{
        method:"GET",mode:"cors",credentials:"omit",redirect:"follow",signal:controller.signal
      });
      if(!response.ok)throw new Error("HTTP "+response.status);
      return this.acceptFeed(await response.json());
    }catch(error){
      fetchError=error;
      console.warn("RALLY: lectura JSON fallida; intentando JSONP.",error);
    }finally{clearTimeout(timer);}
    try{return await this.refreshJsonp();}
    catch(error){
      console.error("RALLY: fallaron ambos métodos de lectura.",fetchError,error);
      throw new Error("No se pudo leer el registro público. JSON: "+(fetchError?.message||"error")+"; JSONP: "+error.message);
    }
  }

  acceptFeed(payload){
    if(!payload?.ok||!payload.data||!["players","groups","tournaments","rounds","matches"].every(k=>Array.isArray(payload.data[k])))
      throw new Error("Respuesta inválida de la base.");
    this.data=payload.data;
    return this.data;
  }

  refreshJsonp(){
    return new Promise((resolve,reject)=>{
      const callback="padelFeed_"+crypto.randomUUID().replace(/-/g,"");
      const script=document.createElement("script");
      let done=false;
      const finish=(error,payload)=>{
        if(done)return;done=true;
        clearTimeout(timer);delete window[callback];script.remove();
        if(error)reject(error);
        else{try{resolve(this.acceptFeed(payload));}catch(err){reject(err);}}
      };
      const timer=setTimeout(()=>finish(new Error("Tiempo de espera agotado")),18000);
      window[callback]=payload=>finish(null,payload);
      script.onerror=()=>finish(new Error("El navegador no cargó el script de Google"));
      const url=new URL(CONFIG.scriptUrl);
      url.searchParams.set("callback",callback);
      url.searchParams.set("t",String(Date.now()));
      script.src=url.toString();
      document.head.appendChild(script);
    });
  }

  async login(idToken){
    this.idToken=idToken;
    const result=await this.call("session",{});
    this.session=result;
    try{sessionStorage.setItem(SESSION_KEY,idToken);}catch{}
    return result;
  }

  logout(){this.idToken=null;this.session=null;try{sessionStorage.removeItem(SESSION_KEY);}catch{}}

  async write(action,payload){
    if(this.demo){
      const value=this.mockWrite(action,payload);
      localStorage.setItem(KEY,JSON.stringify(this.data));
      return value;
    }
    if(!this.session?.canEdit)throw new Error("Inicia sesión como propietario u organizador.");
    if(this.pendingRefresh)await this.pendingRefresh.catch(()=>{});
    const value=await this.call(action,payload);
    if(action==="deleteOrphanPlayers"){
      const ids=new Set(value.ids);this.data.players=this.data.players.filter(p=>!ids.has(p.id));
    }else if(action==="createTournament"&&value?.id){
      this.data.tournaments.push(value);
      this.mergeConfirmedRounds(value.id,payload.generated);
    }else if(action==="addRounds"&&value?.created===payload.generated.length){
      this.mergeConfirmedRounds(payload.tournamentId,payload.generated);
    }else if(["saveScore","createGroup","updateGroup","createPlayer","updatePlayer","setTournamentStatus"].includes(action)&&value?.id){
      const key={saveScore:"matches",createGroup:"groups",updateGroup:"groups",createPlayer:"players",updatePlayer:"players",setTournamentStatus:"tournaments"}[action];
      // Only retain fields already public in the GET feed. Never keep private profile data or organizer emails.
      let item=value;
      if(key==="players")item={id:value.id,name:value.name,active:value.active!==false,createdAt:value.createdAt,age:value.showAge===true?value.age??null:null,photoData:value.showPhoto===true?value.photoData||"":"",showAge:value.showAge===true,showPhoto:value.showPhoto===true};
      if(key==="groups")item={id:value.id,name:value.name,memberIds:value.memberIds||[],active:value.active!==false};
      const i=this.data[key].findIndex(x=>x.id===item.id);
      if(i>=0)this.data[key][i]=item;else this.data[key].push(item);
    }else{
      try{await this.refresh();}catch(error){console.warn("Cambio guardado; lectura pendiente",error);throw new Error("El servidor confirmó el cambio, pero no se pudo actualizar la vista. Recarga antes de repetirlo.");}
    }
    return value;
  }

  mergeConfirmedRounds(tournamentId,batches){
    for(const batch of batches){
      const round={...batch.round,tournamentId};
      if(!this.data.rounds.some(r=>r.id===round.id))this.data.rounds.push(round);
      for(const match of batch.matches){
        if(!this.data.matches.some(m=>m.id===match.id))this.data.matches.push({...match,tournamentId,scoreA:null,scoreB:null});
      }
    }
  }

  async readPersonalProfile(playerId,accessToken){
    if(this.demo)return this.mockProfile("getMyProfile",{playerId,accessToken});
    return this.call("getMyProfile",{playerId,accessToken},true);
  }

  async savePersonalProfile(playerId,accessToken,changes){
    const payload={playerId,accessToken,...changes};
    if(this.demo){
      const result=this.mockProfile("saveMyProfile",payload);
      localStorage.setItem(KEY,JSON.stringify(this.data));
      return result;
    }
    const result=await this.call("saveMyProfile",payload,true);
    await this.refresh();
    return result;
  }

  async call(action,payload,personal=false){
    if(!personal&&!this.idToken)throw new Error("Falta iniciar sesión con Google.");
    return new Promise((resolve,reject)=>{
      const requestId="req_"+crypto.randomUUID().replace(/-/g,"");
      const frame=document.createElement("iframe");
      frame.name="padel_request_"+requestId;
      frame.title="Respuesta del servidor";
      frame.hidden=true;
      const form=document.createElement("form");
      form.method="POST";form.action=CONFIG.scriptUrl;form.target=frame.name;
      form.style.display="none";
      [["requestId",requestId],["action",action],["payload",JSON.stringify(payload)],["idToken",personal?"":this.idToken]].forEach(([name,value])=>{
        const input=document.createElement("input");input.type="hidden";input.name=name;input.value=value;form.appendChild(input);
      });
      let finished=false;
      const clean=()=>{if(finished)return false;finished=true;clearTimeout(timer);window.removeEventListener("message",onMessage);form.remove();frame.remove();return true;};
      const onMessage=e=>{
        const host=(()=>{try{return new URL(e.origin).hostname;}catch{return "";}})();
        const trusted=host==="script.google.com"||host==="script.googleusercontent.com"||host.endsWith(".googleusercontent.com");
        if(!trusted||e.data?.source!=="padel-api"||e.data?.requestId!==requestId)return;
        if(!clean())return;
        if(e.data.result?.ok)resolve(e.data.result.data);
        else {const message=e.data.result?.error||"El servidor rechazó la operación.";
          if(!personal&&/sesión de Google venció|Inicia sesión con Google|Identidad no autorizada/i.test(message))this.logout();
          reject(new Error(message));}
      };
      const timer=setTimeout(()=>{if(clean())reject(new Error("La respuesta tardó demasiado. Actualiza antes de volver a guardar para evitar duplicados."));},25000);
      window.addEventListener("message",onMessage);
      document.body.append(frame,form);
      form.submit();
    });
  }

  mockWrite(action,p){
    const data=this.data,find=(collection,id)=>data[collection].find(x=>x.id===id);
    if(action==="createGroup"){
      const group={id:uuid(),name:p.name,memberIds:[],organizers:[],active:true};data.groups.push(group);return group;
    }
    if(action==="updateGroup"){
      const g=find("groups",p.id);Object.assign(g,p);return g;
    }
    if(action==="setOrganizer"){
      const g=find("groups",p.groupId);
      g.organizers=g.organizers.filter(e=>e!==p.email);
      if(p.grant)g.organizers.push(p.email);
      return {groupId:g.id,organizers:g.organizers};
    }
    if(action==="createPlayer"){
      const player={id:uuid(),name:p.name,active:true,age:null,photoData:"",showPhoto:false,showAge:false,createdAt:new Date().toISOString()};
      data.players.push(player);return player;
    }
    if(action==="createProfileLink"){
      const player=find("players",p.playerId);
      const accessToken=Array.from(crypto.getRandomValues(new Uint8Array(32)),byte=>byte.toString(16).padStart(2,"0")).join("");
      player.profileToken=accessToken; // Solo en la demostración local, nunca en Google Sheets.
      return {playerId:player.id,accessToken};
    }
    if(action==="updatePlayer"){
      const player=find("players",p.id);Object.assign(player,p);return player;
    }
    if(action==="createTournament"){
      const t={...p.tournament,id:uuid(),status:"active",createdAt:new Date().toISOString()};
      data.tournaments.push(t);this.mockBatch(t.id,p.generated);return t;
    }
    if(action==="addRounds"){
      this.mockBatch(p.tournamentId,p.generated);return {created:p.generated.length};
    }
    if(action==="saveScore"){
      const m=find("matches",p.matchId);m.scoreA=p.scoreA;m.scoreB=p.scoreB;return m;
    }
    if(action==="setTournamentStatus"){
      const t=find("tournaments",p.tournamentId),ms=data.matches.filter(m=>m.tournamentId===t.id);
      const played=ms.filter(m=>m.scoreA!=null&&m.scoreB!=null).length;
      if(p.status==="finished"&&(!played||(played!==ms.length&&!p.allowPartial)))throw new Error("Registra resultados o confirma el cierre anticipado.");
      t.status=p.status;t.partial=p.status==="finished"&&played!==ms.length;return t;
    }
    if(action==="deleteOrphanPlayers"){
      const ids=new Set(p.ids), used=new Set([...data.groups.flatMap(g=>g.memberIds||[]),...data.tournaments.flatMap(t=>t.playerIds||[]),...data.matches.flatMap(m=>[...m.teamA,...m.teamB]),...data.rounds.flatMap(r=>r.rests||[])]);
      if(p.confirm!=="ELIMINAR"||!ids.size||p.ids.some(id=>used.has(id)||!find("players",id)))throw new Error("No se pueden eliminar los jugadores seleccionados.");
      data.players=data.players.filter(x=>!ids.has(x.id));return {ids:p.ids};
    }
    if(action==="deleteGroup"||action==="deleteTournament"){
      const group=action==="deleteGroup",obj=find(group?"groups":"tournaments",p.id);
      if(!obj||obj.name!==p.confirmName)throw new Error("Confirmación incorrecta.");
      const ids=new Set(group?data.tournaments.filter(t=>t.groupId===p.id).map(t=>t.id):[p.id]);
      data.tournaments=data.tournaments.filter(t=>!ids.has(t.id));
      for(const key of ["rounds","matches"])data[key]=data[key].filter(m=>!ids.has(m.tournamentId));
      if(group)data.groups=data.groups.filter(g=>g.id!==p.id);
      return {id:p.id,tournamentIds:[...ids]};
    }
    throw new Error("Operación desconocida: "+action);
  }

  mockProfile(action,p){
    const player=this.data.players.find(x=>x.id===p.playerId);
    if(!player||!p.accessToken||player.profileToken!==p.accessToken)
      throw new Error("Enlace personal inválido. Solicita uno nuevo al organizador.");
    if(action==="saveMyProfile"){
      const {name,age,photoData,showAge,showPhoto}=p;
      if(typeof name!=="string"||name.trim().length<2)throw new Error("Escribe un nombre válido.");
      Object.assign(player,{name:name.trim(),age,showAge,showPhoto});
      if(photoData!==undefined)player.photoData=photoData;
    }
    return {id:player.id,name:player.name,age:player.age??null,photoData:player.photoData||"",
      showAge:player.showAge===true,showPhoto:player.showPhoto===true,active:player.active!==false};
  }

  mockBatch(tournamentId,batches){
    batches.forEach(batch=>{
      this.data.rounds.push({...batch.round,tournamentId});
      this.data.matches.push(...batch.matches.map(m=>({...m,tournamentId})));
    });
  }
}
