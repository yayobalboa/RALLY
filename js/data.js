
import {CONFIG,isConfigured} from "../config.js";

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
  const tournaments=[{
    id:tournamentId,
    name:"Americano inaugural",
    date:localDate(),
    groupId,
    playerIds:ids,
    courts:1,
    format:"firstTo",
    target:3,
    minutes:15,
    tier:"social",
    generationMode:"variety",
    priority:"balanced",
    status:"finished",
    createdAt:new Date().toISOString()
  }];

  const samples=[
    [[0,2],[1,5],3,2],
    [[1,4],[2,3],3,0],
    [[0,4],[2,5],3,1],
    [[0,1],[3,5],3,2],
    [[1,3],[2,4],3,1],
    [[0,5],[3,4],3,2]
  ];

  const rounds=[],matches=[];

  samples.forEach(([a,b,scoreA,scoreB],i)=>{
    const roundId="demo-round-"+(i+1),active=[...a,...b];

    rounds.push({
      id:roundId,
      number:i+1,
      tournamentId,
      rests:ids.filter((_,j)=>!active.includes(j))
    });

    matches.push({
      id:"demo-match-"+(i+1),
      tournamentId,
      roundId,
      roundNumber:i+1,
      court:1,
      teamA:a.map(j=>ids[j]),
      teamB:b.map(j=>ids[j]),
      scoreA,
      scoreB
    });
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
      try{
        this.data=JSON.parse(localStorage.getItem(KEY))||exampleData();
      }
      catch{
        this.data=exampleData();
      }

      this.session={
        owner:true,
        canEdit:true,
        email:"demo@local",
        groupIds:this.data.groups.map(g=>g.id)
      };
    }else{
      await this.refresh();
    }

    return this.data;
  }

  async refresh(){
    if(this.demo)return this.data;

    // Primero intentamos JSON mediante fetch.
    // JSONP queda como metodo alternativo.

    let fetchError;
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),12000);

    try{
      const url=new URL(CONFIG.scriptUrl);
      url.searchParams.set("t",String(Date.now()));

      const response=await fetch(url.toString(),{
        method:"GET",
        mode:"cors",
        credentials:"omit",
        redirect:"follow",
        signal:controller.signal
      });

      if(!response.ok){
        throw new Error("HTTP "+response.status);
      }

      return this.acceptFeed(await response.json());

    }catch(error){
      fetchError=error;
      console.warn(
        "RALLY: lectura JSON fallida; intentando JSONP.",
        error
      );

    }finally{
      clearTimeout(timer);
    }

    try{
      return await this.refreshJsonp();

    }catch(error){
      console.error(
        "RALLY: fallaron ambos métodos de lectura.",
        fetchError,
        error
      );

      throw new Error(
        "No se pudo leer el registro público. JSON: "+
        (fetchError?.message||"error")+
        "; JSONP: "+
        error.message
      );
    }
  }

  acceptFeed(payload){
    if(
      !payload?.ok||
      !payload.data||
      !["players","groups","tournaments","rounds","matches"]
      .every(k=>Array.isArray(payload.data[k]))
    ){
      throw new Error("Respuesta inválida de la base.");
    }

    this.data=payload.data;
    return this.data;
  }

  refreshJsonp(){
    return new Promise((resolve,reject)=>{
      const callback="padelFeed_"+
        crypto.randomUUID().replace(/-/g,"");

      const script=document.createElement("script");

      let done=false;

      const finish=(error,payload)=>{
        if(done)return;

        done=true;
        clearTimeout(timer);
        delete window[callback];
        script.remove();

        if(error){
          reject(error);
        }else{
          try{
            resolve(this.acceptFeed(payload));
          }catch(err){
            reject(err);
          }
        }
      };

      const timer=setTimeout(
        ()=>finish(new Error("Tiempo de espera agotado")),
        18000
      );

      window[callback]=payload=>finish(null,payload);

      script.onerror=()=>finish(
        new Error("El navegador no cargó el script de Google")
      );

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

    return result;
  }

  logout(){
    this.idToken=null;
    this.session=null;
  }

  async write(action,payload){
    if(this.demo){
      const value=this.mockWrite(action,payload);

      localStorage.setItem(
        KEY,
        JSON.stringify(this.data)
      );

      return value;
    }

    if(!this.session?.canEdit){
      throw new Error(
        "Inicia sesión como propietario u organizador."
      );
    }

    const value=await this.call(action,payload);

    await this.refresh();

    return value;
  }

  async readPersonalProfile(playerId,accessToken){
    if(this.demo){
      return this.mockProfile(
        "getMyProfile",
        {playerId,accessToken}
      );
    }

    return this.call(
      "getMyProfile",
      {playerId,accessToken},
      true
    );
  }

  async savePersonalProfile(playerId,accessToken,changes){
    const payload={playerId,accessToken,...changes};

    if(this.demo){
      const result=this.mockProfile(
        "saveMyProfile",
        payload
      );

      localStorage.setItem(
        KEY,
        JSON.stringify(this.data)
      );

      return result;
    }

    const result=await this.call(
      "saveMyProfile",
      payload,
      true
    );

    await this.refresh();

    return result;
  }

  async call(action,payload,personal=false){
    if(!personal&&!this.idToken){
      throw new Error("Falta iniciar sesión con Google.");
    }

    return new Promise((resolve,reject)=>{
      const requestId="req_"+
        crypto.randomUUID().replace(/-/g,"");

      const frame=document.createElement("iframe");

      frame.name="padel_request_"+requestId;
      frame.title="Respuesta del servidor";
      frame.hidden=true;

      const form=document.createElement("form");

      form.method="POST";
      form.action=CONFIG.scriptUrl;
      form.target=frame.name;
      form.style.display="none";

      [
        ["requestId",requestId],
        ["action",action],
        ["payload",JSON.stringify(payload)],
        ["idToken",personal?"":this.idToken]
      ].forEach(([name,value])=>{
        const input=document.createElement("input");

        input.type="hidden";
        input.name=name;
        input.value=value;

        form.appendChild(input);
      });

      let finished=false;

      const clean=()=>{
        if(finished)return false;

        finished=true;

        clearTimeout(timer);
        window.removeEventListener("message",onMessage);

        form.remove();
        frame.remove();

        return true;
      };

      const onMessage=e=>{
        const host=(()=>{
          try{
            return new URL(e.origin).hostname;
          }catch{
            return "";
          }
        })();

        const trusted=
          host==="script.google.com"||
          host==="script.googleusercontent.com"||
          host.endsWith(".googleusercontent.com");

        if(
          !trusted||
          e.data?.source!=="padel-api"||
          e.data?.requestId!==requestId
        ){
          return;
        }

        if(!clean())return;

        if(e.data.result?.ok){
          resolve(e.data.result.data);
        }else{
          reject(
            new Error(
              e.data.result?.error||
              "El servidor rechazó la operación."
            )
          );
        }
      };

      const timer=setTimeout(()=>{
        if(clean()){
          reject(
            new Error(
              "La respuesta tardó demasiado. Actualiza antes de volver a guardar para evitar duplicados."
            )
          );
        }
      },25000);

      window.addEventListener("message",onMessage);

      document.body.append(frame,form);

      form.submit();
    });
  }

  mockWrite(action,p){
    const data=this.data;

    const find=(collection,id)=>
      data[collection].find(x=>x.id===id);

    if(action==="createGroup"){
      const group={
        id:uuid(),
        name:p.name,
        memberIds:[],
        organizers:[],
        active:true
      };

      data.groups.push(group);

      return group;
    }

    if(action==="updateGroup"){
      const g=find("groups",p.id);

      Object.assign(g,p);

      return g;
    }

    if(action==="setOrganizer"){
      const g=find("groups",p.groupId);

      g.organizers=g.organizers.filter(
        e=>e!==p.email
      );

      if(p.grant){
        g.organizers.push(p.email);
      }

      return {
        groupId:g.id,
        organizers:g.organizers
      };
    }

    if(action==="createPlayer"){
      const player={
        id:uuid(),
        name:p.name,
        active:true,
        age:null,
        photoData:"",
        showPhoto:false,
        showAge:false,
        createdAt:new Date().toISOString()
      };

      data.players.push(player);

      return player;
    }

    if(action==="createProfileLink"){
      const player=find("players",p.playerId);

      const accessToken=Array.from(
        crypto.getRandomValues(new Uint8Array(32)),
        byte=>byte.toString(16).padStart(2,"0")
      ).join("");

      // Solo para la demostracion local.

      player.profileToken=accessToken;

      return {
        playerId:player.id,
        accessToken
      };
    }

    if(action==="updatePlayer"){
      const player=find("players",p.id);

      Object.assign(player,p);

      return player;
    }

    if(action==="createTournament"){
      const t={
        ...p.tournament,
        id:uuid(),
        status:"active",
        createdAt:new Date().toISOString()
      };

      data.tournaments.push(t);

      this.mockBatch(t.id,p.generated);

      return t;
    }

    if(action==="addRounds"){
      this.mockBatch(
        p.tournamentId,
        p.generated
      );

      return {
        created:p.generated.length
      };
    }

    if(action==="saveScore"){
      const m=find("matches",p.matchId);

      m.scoreA=p.scoreA;
      m.scoreB=p.scoreB;

      return m;
    }

    if(action==="setTournamentStatus"){
      const t=find("tournaments",p.tournamentId);

      t.status=p.status;

      return t;
    }

    throw new Error(
      "Operación desconocida: "+action
    );
  }

  mockProfile(action,p){
    const player=this.data.players.find(
      x=>x.id===p.playerId
    );

    if(
      !player||
      !p.accessToken||
      player.profileToken!==p.accessToken
    ){
      throw new Error(
        "Enlace personal inválido. Solicita uno nuevo al organizador."
      );
    }

    if(action==="saveMyProfile"){
      const {
        name,
        age,
        photoData,
        showAge,
        showPhoto
      }=p;

      if(
        typeof name!=="string"||
        name.trim().length<2
      ){
        throw new Error(
          "Escribe un nombre válido."
        );
      }

      Object.assign(player,{
        name:name.trim(),
        age,
        showAge,
        showPhoto
      });

      if(photoData!==undefined){
        player.photoData=photoData;
      }
    }

    return {
      id:player.id,
      name:player.name,
      age:player.age??null,
      photoData:player.photoData||"",
      showAge:player.showAge===true,
      showPhoto:player.showPhoto===true,
      active:player.active!==false
    };
  }

  mockBatch(tournamentId,batches){
    batches.forEach(batch=>{
      this.data.rounds.push({
        ...batch.round,
        tournamentId
      });

      this.data.matches.push(
        ...batch.matches.map(m=>({
          ...m,
          tournamentId
        }))
      );
    });
  }
}
