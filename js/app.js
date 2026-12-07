import {CONFIG,isConfigured} from "../config.js";
import {PadelStore} from "./data.js";
import {generateRounds} from "./scheduler.js";
import {standingsFor,historicalRanking,getRatings,playerHistory,isScoreValid} from "./scoring.js";

const store=new PadelStore();
const $=selector=>document.querySelector(selector);
const esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
const nameById=id=>store.data.players.find(p=>p.id===id)?.name||"Jugador";
const teamName=arr=>arr.map(nameById).join(" + ");
const fmtDate=date=>date?new Date(date+"T12:00:00").toLocaleDateString("es-MX",{day:"numeric",month:"short",year:"numeric"}):"—";
const today=()=>new Date().toLocaleDateString("en-CA");
const initials=name=>name.split(/\s+/).slice(0,2).map(p=>p[0]||"").join("").toUpperCase();
const htmlAvatar=(name,index=0)=>`<span class="avatar ${index%2?"alt":""}">${esc(initials(name))}</span>`;
const statusLabel=t=>t.status==="finished"?(t.partial?'<span class="tag gold">Cierre anticipado</span>':'<span class="tag gold">Finalizado</span>'):'<span class="tag blue">En juego</span>';
const priorityNames={balanced:"Equilibrado",rotation:"Máxima rotación",rest:"Mínima espera"};
const priorityDescriptions={
  balanced:"Combina descansos repartidos, compañeros distintos y variedad de rivales.",
  rotation:"Favorece conocer más compañeros y enfrentarse a más rivales; puede aceptar algún descanso seguido.",
  rest:"Evita al máximo descansar dos rondas consecutivas; puede repetir antes algunas parejas o rivales.",
};
const canEditGroup=id=>Boolean(store.session?.owner || store.session?.groupIds?.includes(id));
let currentView="inicio",activeGroup="all",selectedTournament=null,toastTimer=null,googleInitialized=false,working=false;
let personalLink=null,personalRecord=null,personalError="",photoRemoved=false,sharedLink="";
const profileRoute=()=>{
  const found=location.hash.match(/^#mi-perfil\/([^/]+)\/([a-f0-9]{64})$/);
  return found?{playerId:decodeURIComponent(found[1]),accessToken:found[2]}:null;
};

async function loadPersonalLink(){
  personalLink=profileRoute();personalRecord=null;personalError="";photoRemoved=false;
  if(personalLink){
    try{personalRecord=await store.readPersonalProfile(personalLink.playerId,personalLink.accessToken);}
    catch(error){personalError=error.message||"No fue posible abrir este perfil.";}
  }
  render();
}

async function compressPhoto(file){
  if(!file.type.startsWith("image/"))throw new Error("Selecciona una foto en formato de imagen.");
  if(file.size>12*1024*1024)throw new Error("La foto original no puede superar los 12 MB.");
  const objectUrl=URL.createObjectURL(file);
  try{
    const img=new Image();
    img.src=objectUrl;
    await img.decode();
    if(!img.naturalWidth||!img.naturalHeight)throw new Error("No se pudo leer la imagen.");
    const canvas=document.createElement("canvas");canvas.width=160;canvas.height=160;
    const ctx=canvas.getContext("2d");
    const edge=Math.min(img.naturalWidth,img.naturalHeight);
    const sourceX=(img.naturalWidth-edge)/2,sourceY=(img.naturalHeight-edge)/2;
    ctx.fillStyle="#fff";ctx.fillRect(0,0,160,160);
    ctx.drawImage(img,sourceX,sourceY,edge,edge,0,0,160,160);
    for(const quality of [0.74,0.58,0.43,0.3]){
      const result=canvas.toDataURL("image/jpeg",quality);
      if(result.length<=36000)return result;
    }
    throw new Error("No pudimos comprimir esta foto. Intenta con otra.");
  }finally{URL.revokeObjectURL(objectUrl);}
}

function notify(message,error=false){
  const el=$("#toast");el.textContent=message;el.className="toast visible"+(error?" error":"");
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>el.className="toast",4700);
}

async function task(fn){
  if(working)return;
  working=true;
  $("#connection").textContent="Guardando / sincronizando…";
  try{await fn();render();}
  catch(error){console.error(error);notify(error.message||"Ocurrió un problema.",true);}
  finally{working=false;if(!personalLink){$("#connection").textContent=store.demo?"Vista de ejemplo":store.session?.canEdit?"Sesión de organización":"Consulta pública";if(!store.session&&!store.demo)render();}}
}

function filteredTournaments(){return [...store.data.tournaments].filter(t=>activeGroup==="all"||t.groupId===activeGroup)
  .sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt.localeCompare(a.createdAt));}
function groupName(id){return store.data.groups.find(g=>g.id===id)?.name||"Grupo";}
function setView(view){currentView=view;selectedTournament=null;render();window.scrollTo({top:0,behavior:"smooth"});}
function groupOptions(includeAll=true){return `${includeAll?'<option value="all">Todos los grupos</option>':''}${store.data.groups.filter(g=>g.active!==false).map(g=>`<option value="${esc(g.id)}" ${activeGroup===g.id?"selected":""}>${esc(g.name)}</option>`).join("")}`;}

function render(){
  document.body.classList.toggle("profile-mode",Boolean(personalLink));
  if(personalLink){$("#view").innerHTML=personalProfileView();return;}
  $("#connection").textContent=working?"Guardando / sincronizando…":store.demo?"Vista de ejemplo":store.session?.canEdit?"Sesión de organización":"Consulta pública";
  if(activeGroup!=="all"&&!store.data.groups.some(g=>g.id===activeGroup&&g.active!==false))activeGroup="all";
  $("#groupSelect").innerHTML=groupOptions();
  $("#groupSelect").value=activeGroup;
  $("#signOut").hidden=store.demo||!store.session;
  document.querySelectorAll('[data-action="navigate"]').forEach(el=>el.classList.toggle("active",el.dataset.view===currentView));
  const alert=store.demo?'<div class="demo-alert"><b>MODO DEMOSTRACIÓN.</b> Los cambios se guardan solo en este navegador. Para sincronizar a todos los dispositivos, configura Google Sheets siguiendo el README.</div>':'';
  const views={inicio:homeView,torneos:tournamentsView,ranking:rankingView,jugadores:playersView,grupos:groupsView};
  $("#view").innerHTML=alert+(selectedTournament?detailView(selectedTournament):(views[currentView]||homeView)());
  showGoogleButton();
}

function personalProfileView(){
  if(personalError)return `<div class="card profile-panel"><div class="eyebrow">RALLY · MI PERFIL</div><h1>Enlace no disponible</h1><p>${esc(personalError)}</p><p class="muted">Pídele al organizador que te genere otro enlace personal.</p><button class="button button-outline" data-action="leave-profile">Volver a la liga</button></div>`;
  if(!personalRecord)return `<div class="card profile-panel"><h1>Cargando tu perfil…</h1></div>`;
  const p=personalRecord;
  const photo=p.photoData&&!photoRemoved?`<img class="profile-photo" src="${esc(p.photoData)}" alt="Tu fotografía"/>`:`<span class="avatar profile-photo-placeholder">${esc(initials(p.name))}</span>`;
  return `<div class="profile-panel"><div class="eyebrow">RALLY · ACCESO PERSONAL</div><h1>¡Hola, ${esc(p.name)}!</h1>
    <p class="section-description">Actualiza tu información cuando quieras. No necesitas crear una cuenta ni usar correo electrónico.</p>
    ${store.demo?'<div class="demo-alert">Demostración: el perfil solo se guarda en este navegador.</div>':''}
    <form data-form="personal-profile" class="card personal-form">
      <div class="profile-photo-row"><div id="profilePhotoPreview">${photo}</div><div><h3>Tu foto <span class="muted small">(opcional)</span></h3>
        <p class="muted small">Se recorta y comprime para guardarla en la liga.</p><input type="file" name="photoFile" id="personalPhotoFile" accept="image/jpeg,image/png,image/webp"/>
        ${p.photoData?'<button type="button" class="button button-text button-sm" data-action="remove-photo">Quitar foto</button>':''}</div></div>
      <div class="form-grid"><div class="field"><label for="personalName">Nombre o apodo</label><input id="personalName" name="name" required minlength="2" maxlength="80" value="${esc(p.name)}"/></div>
      <div class="field"><label for="personalAge">Edad (opcional)</label><input id="personalAge" type="number" min="0" max="120" name="age" placeholder="Prefiero no decir" value="${p.age??""}"/></div></div>
      <hr/><h3>¿Qué pueden ver los demás?</h3><p class="muted small">Por defecto tu edad y foto son privadas. Puedes mostrarlas o esconderlas aquí, sin afectar tu ranking.</p>
      <label class="check-pill"><input type="checkbox" name="showPhoto" ${p.showPhoto&&!photoRemoved?"checked":""}/> Mostrar mi foto a los demás</label>
      <label class="check-pill"><input type="checkbox" name="showAge" ${p.showAge?"checked":""}/> Mostrar mi edad a los demás</label>
      <div class="profile-actions"><button type="submit" class="button">Guardar mi perfil</button><button type="button" class="button button-outline" data-action="leave-profile">Ver la liga</button></div>
    </form><p class="muted small profile-tip">🔒 Este enlace es tu llave de edición. Guárdalo y no lo reenvíes: quien lo tenga podrá cambiar tu perfil. El organizador puede invalidarlo y crear otro.</p></div>`;
}

function homeView(){
  const tours=filteredTournaments(),running=tours.filter(t=>t.status==="active"),ranking=historicalRanking(store.data,activeGroup);
  const players=activeGroup==="all"?store.data.players.filter(p=>p.active!==false):store.data.players.filter(p=>p.active!==false&&store.data.groups.find(g=>g.id===activeGroup)?.memberIds.includes(p.id));
  const canCreate=store.demo||store.session?.owner||(activeGroup!=="all"&&canEditGroup(activeGroup));
  return `<div class="hero"><div><div class="eyebrow">BIENVENIDO A LA CANCHA</div>
    <h1>La reta tiene<br/><span class="highlight">otro nivel.</span></h1>
    <p class="lead">Americanos inteligentes, parejas que rotan, descansos justos y un ranking que cuenta tu historia.</p>
    <div class="actions row wrap"><button class="button" data-action="new-tournament" ${canCreate?"":"disabled"}>Crear torneo</button>
    <button class="button button-outline" data-action="navigate" data-view="ranking">Ver ranking</button></div></div>
    <div class="hero-mark" aria-hidden="true">R·</div></div>
    <div class="stats-grid">
      ${metric("Jugadores",players.length,"Registrados en esta vista")}
      ${metric("Torneos",tours.length,"Historial guardado")}
      ${metric("En curso",running.length,"Partidos por completar")}
      ${metric("Grupos",store.data.groups.length,"Clubes independientes")}
    </div>
    <div class="grid-two"><section class="card"><div class="card-title"><h2>Últimos torneos</h2><button class="button button-text button-sm" data-action="navigate" data-view="torneos">Ver todos</button></div>
      ${tours.length?tours.slice(0,5).map(t=>tournamentRow(t)).join(""):'<div class="empty">Todavía no hay torneos. ¡Organiza el primero!</div>'}
    </section><section class="card"><div class="card-title"><h2>Top del ranking</h2><span class="tag">52 semanas</span></div>
      ${ranking.filter(r=>r.points>0).length?ranking.slice(0,5).map((p,i)=>`<div class="list-row"><span class="place ${i===0?"first":""}">${i+1}</span>${htmlAvatar(p.name,i)}<div class="list-main"><strong>${esc(p.name)}</strong><small>${p.tournaments} torneos puntuables</small></div><strong class="highlight">${p.points} pts</strong></div>`).join(""):'<div class="empty">Finaliza torneos para inaugurar el ranking.</div>'}
    </section></div>`;
}

function metric(label,value,sub){return `<div class="metric"><div class="label">${esc(label)}</div><div class="metric-value">${value}</div><div class="metric-sub">${esc(sub)}</div></div>`;}
function tournamentRow(t){return `<button class="list-row card-action" data-action="open-tournament" data-id="${esc(t.id)}" style="background:none;border:0;border-bottom:1px solid var(--line);padding:14px 0;border-radius:0">
  <span class="avatar">◈</span><span class="list-main"><strong>${esc(t.name)}</strong><small>${esc(groupName(t.groupId))} · ${fmtDate(t.date)} · ${t.courts} cancha(s)</small></span>${statusLabel(t)}</button>`;}

function tournamentsView(){
  const list=filteredTournaments();
  const canCreate=store.session?.owner||store.data.groups.some(g=>canEditGroup(g.id));
  return `<div class="section-heading"><div><div class="eyebrow">EL CALENDARIO</div><h1>Torneos</h1><p class="section-description">Cada partido, cada punto y cada compañero quedan registrados.</p></div>
    ${canCreate?'<button class="button" data-action="new-tournament">+ Nuevo torneo</button>':''}</div>
    <div class="cards">${list.map(t=>{
      const count=store.data.matches.filter(m=>m.tournamentId===t.id).length;
      const complete=store.data.matches.filter(m=>m.tournamentId===t.id&&isScoreValid(t,m.scoreA,m.scoreB)).length;
      return `<button class="card card-action" data-action="open-tournament" data-id="${esc(t.id)}">
        <div class="between">${statusLabel(t)}<span class="muted small">${fmtDate(t.date)}</span></div><h2 style="margin:17px 0 8px">${esc(t.name)}</h2>
        <p class="muted">${esc(groupName(t.groupId))}</p><hr/>
        <div class="between"><span>${t.playerIds.length} jugadores · ${t.courts} cancha(s)</span><strong>${complete}/${count}</strong></div>
      </button>`;}).join("")}</div>${!list.length?'<div class="empty">No hay torneos para este grupo.</div>':''}`;
}

function detailView(id){
  const t=store.data.tournaments.find(t=>t.id===id);
  if(!t)return '<div class="empty">No se encontró el torneo.</div>';
  const rounds=store.data.rounds.filter(r=>r.tournamentId===id).sort((a,b)=>a.number-b.number);
  const matches=store.data.matches.filter(m=>m.tournamentId===id);
  const standings=standingsFor(t,matches);
  const editable=canEditGroup(t.groupId);
  const scored=matches.filter(m=>isScoreValid(t,m.scoreA,m.scoreB)).length;
  return `<div class="section-heading"><div><div class="eyebrow">${esc(groupName(t.groupId))}</div>
    <button class="button button-text button-sm" data-action="back-tournaments" style="margin-bottom:14px">Volver a torneos</button>
    <h1>${esc(t.name)}</h1><p class="section-description">${fmtDate(t.date)} · ${t.playerIds.length} jugadores · ${t.courts} cancha(s) · ${t.format==="timed"?`${t.minutes} minutos`:`Primero a ${t.target}`} · ${t.generationMode==="balanced"?"Parejas equilibradas por Elo":"Parejas variadas"} · Prioridad: ${priorityNames[t.priority]||"Equilibrado"}</p></div>
    ${statusLabel(t)}</div>
    <div class="row wrap" style="margin-bottom:18px">${editable&&t.status==="active"?`<button class="button" data-action="add-rounds" data-id="${esc(t.id)}">+ Generar rondas</button><button class="button button-outline" data-action="finish-tournament" data-id="${esc(t.id)}">Finalizar torneo</button>`:""}
    ${editable&&t.status==="finished"?`<button class="button button-outline" data-action="reopen-tournament" data-id="${esc(t.id)}">Reabrir torneo</button>`:""}
    ${editable&&t.status==="active"&&scored>0&&scored<matches.length?`<button class="button button-outline" data-action="finish-partial" data-id="${esc(t.id)}">Cerrar con lo jugado</button>`:""}
    ${store.session?.owner?`<button class="button button-text" data-action="delete-tournament" data-id="${esc(t.id)}">Eliminar torneo</button>`:""}
    <span class="tag blue">${scored} de ${matches.length} resultados</span></div>
    <div class="grid-two" style="align-items:start"><section><h2>Enfrentamientos</h2>
      ${rounds.map(r=>`<div class="round-card"><div class="round-head"><h3 style="margin:0">Ronda ${r.number}</h3><span class="tag gray">${r.rests.length} descansan</span></div>
      ${matches.filter(m=>m.roundId===r.id).sort((a,b)=>a.court-b.court).map(m=>`<div class="court"><div class="court-head">CANCHA ${m.court}</div>
        <div class="match"><div class="team">${esc(teamName(m.teamA))}</div><div class="score">
        ${editable&&t.status==="active"?`<input aria-label="Puntos pareja A" type="number" min="0" max="${t.format==="firstTo"?t.target:999}" form="score-${esc(m.id)}" name="scoreA" value="${m.scoreA??""}" placeholder="–"/> <strong>:</strong>
          <input aria-label="Puntos pareja B" type="number" min="0" max="${t.format==="firstTo"?t.target:999}" form="score-${esc(m.id)}" name="scoreB" value="${m.scoreB??""}" placeholder="–"/>`:
          `<strong>${t.status==="finished"&&!isScoreValid(t,m.scoreA,m.scoreB)?"No jugado":`${m.scoreA??"–"} : ${m.scoreB??"–"}`}</strong>`}
        </div><div class="team">${esc(teamName(m.teamB))}</div></div>
        ${editable&&t.status==="active"?`<form id="score-${esc(m.id)}" data-form="score" data-id="${esc(m.id)}"><div class="row end" style="margin-top:12px"><button type="submit" class="button button-outline button-sm">Guardar resultado</button></div></form>`:""}
      </div>`).join("")}
      <div class="rest-line">Descansan: ${r.rests.length?r.rests.map(nameById).map(esc).join(", "):"nadie"}</div></div>`).join("")}
      ${!rounds.length?'<div class="empty">Aún no hay rondas.</div>':''}
    </section><section class="card"><div class="card-title"><h2>Tabla del torneo</h2><span class="tag">Individual</span></div>
      <div class="table-scroll"><table class="data-table"><thead><tr><th>#</th><th>Jugador</th><th>PJ</th><th>PG</th><th>Pts</th><th>Prom.</th></tr></thead><tbody>
      ${standings.map((s,i)=>`<tr><td><span class="place ${i===0?"first":""}">${i+1}</span></td><td>${esc(nameById(s.playerId))}</td><td>${s.played}</td><td>${s.won}</td><td><strong>${s.points}</strong></td><td>${s.average.toFixed(2)}</td></tr>`).join("")}
      </tbody></table></div><p class="muted small" style="margin-top:12px">Promedio por partido para no perjudicar a quienes jugaron menos. PG: partidos ganados.</p></section></div>`;
}

function rankingView(){
  const rows=historicalRanking(store.data,activeGroup).filter(r=>store.data.groups.some(g=>g.memberIds.includes(r.playerId))||r.tournaments>0);
  const ratings=getRatings(store.data,activeGroup);
  return `<div class="section-heading"><div><div class="eyebrow">EL CIRCUITO</div><h1>Ranking histórico</h1>
    <p class="section-description">Inspirado en FIP: mejores 22 torneos de las últimas 52 semanas. Escala de puntos amateur.</p></div><span class="tag gold">Temporada móvil</span></div>
    <div class="card"><div class="table-scroll"><table class="data-table"><thead><tr><th>Pos.</th><th>Jugador</th><th>Torneos</th><th>Puntos ranking</th><th>Nivel Elo</th></tr></thead><tbody>
    ${rows.map((r,i)=>`<tr><td><span class="place ${i===0?"first":""}">${r.tournaments?i+1:"—"}</span></td><td><strong>${esc(r.name)}</strong></td><td>${r.tournaments}</td>
      <td><strong class="highlight">${r.points}</strong></td><td>${Math.round(ratings[r.playerId]||1500)}</td></tr>`).join("")}
    </tbody></table></div></div><div class="card" style="margin-top:18px"><h3>¿Cómo se calcula?</h3>
    <p>Al finalizar cada torneo se reparten puntos por posición: 100 al 1.º, 70 al 2.º, 50 al 3.º, 35 al 4.º, y así sucesivamente. Las ligas y especiales tienen multiplicadores 1.5× y 2×. Solo cuentan los 22 mejores resultados de los 364 días anteriores.</p>
    <p class="muted small">Este sistema está inspirado en la estructura temporal de la FIP, pero sus puntos y categorías son propios de tu liga; no es el ranking profesional oficial. El nivel Elo se estima por resultados de partidos y se usa para equilibrar equipos.</p></div>`;
}

function playersView(){
  const group=store.data.groups.find(g=>g.id===activeGroup);
  const list=store.data.players.filter(p=>activeGroup==="all"||group?.memberIds.includes(p.id));
  const rating=getRatings(store.data,activeGroup);
  const editable=store.session?.owner||store.session?.canEdit;
  return `<div class="section-heading"><div><div class="eyebrow">LA COMUNIDAD</div><h1>Jugadores</h1><p class="section-description">Registro permanente con estadísticas acumuladas. Cada jugador puede actualizar su perfil mediante un enlace personal, sin correo.</p></div>
    ${editable?'<button class="button" data-action="add-player">+ Agregar jugador</button>':''}${store.session?.owner?'<button class="button button-outline" data-action="clean-players">Limpiar jugadores sin grupo</button>':''}</div>
    <div class="cards">${list.map((p,i)=>{const stats=playerHistory(store.data,p.id,activeGroup);
      const allowed=store.session?.owner||store.data.groups.some(g=>g.memberIds.includes(p.id)&&canEditGroup(g.id));
      const picture=p.photoData?`<img class="avatar-photo" src="${esc(p.photoData)}" alt="Foto de ${esc(p.name)}"/>`:htmlAvatar(p.name,i);
      return `<div class="card"><div class="row">${picture}<div class="list-main"><h3 style="margin:0">${esc(p.name)}</h3><small class="muted">${p.active===false?"Inactivo":"Jugador activo"}${p.age!==null&&p.age!==undefined?` · ${Number(p.age)} años`:""}</small></div>${store.session?.owner?`<button class="button button-text button-sm" data-action="edit-player" data-id="${esc(p.id)}">Editar</button>`:""}</div>
      ${allowed?`<button class="button button-outline button-sm" style="margin-top:14px" data-action="create-profile-link" data-id="${esc(p.id)}">🔗 Generar acceso personal</button>`:""}
      <hr/><div class="info-grid"><div class="info-box"><small>Partidos</small><strong>${stats.played}</strong></div><div class="info-box"><small>Victorias</small><strong>${stats.won}</strong></div><div class="info-box"><small>Nivel Elo</small><strong>${Math.round(rating[p.id]||1500)}</strong></div></div></div>`;
    }).join("")}</div>${!list.length?'<div class="empty">Aún no hay jugadores en este grupo.</div>':''}`;
}

function groupsView(){
  const editable=store.session?.owner;
  return `<div class="section-heading"><div><div class="eyebrow">CLUBES Y AMIGOS</div><h1>Grupos</h1>
    <p class="section-description">Un solo jugador puede pertenecer a varios clubes, cada uno con sus torneos y ranking.</p></div>
    ${editable?'<button class="button" data-action="new-group">+ Crear grupo</button>':''}</div>
    <div class="cards">${store.data.groups.filter(g=>g.active!==false).map(g=>`<div class="card">
      <span class="tag blue">GRUPO</span><h2 style="margin:18px 0 8px">${esc(g.name)}</h2>
      <p class="muted">${g.memberIds.length} miembros · ${store.data.tournaments.filter(t=>t.groupId===g.id).length} torneos</p>
      <hr/><div class="row wrap"><button class="button button-outline button-sm" data-action="choose-group" data-id="${esc(g.id)}">Ver grupo</button>
      ${canEditGroup(g.id)?`<button class="button button-outline button-sm" data-action="members-group" data-id="${esc(g.id)}">Miembros</button>`:""}
      ${editable?`<button class="button button-outline button-sm" data-action="edit-group" data-id="${esc(g.id)}">Editar nombre</button>`:""}
      ${editable?`<button class="button button-text button-sm" data-action="delete-group" data-id="${esc(g.id)}">Eliminar grupo</button>`:""}
      ${editable?`<button class="button button-text button-sm" data-action="organizers-group" data-id="${esc(g.id)}">Permisos</button>`:""}</div>
    </div>`).join("")}</div>${!store.data.groups.length?'<div class="empty">Crea tu primer grupo para empezar.</div>':''}`;
}

function modal(title,body){
  $("#modalContent").innerHTML=`<div class="dialog-inner"><div class="dialog-header"><h2>${esc(title)}</h2><button class="close" data-action="close-modal" aria-label="Cerrar">×</button></div>${body}</div>`;
  $("#modal").showModal();
}
function buttons(label="Guardar"){return `<div class="modal-actions"><button type="button" class="button button-text" data-action="close-modal">Cancelar</button><button class="button" type="submit">${esc(label)}</button></div>`;}
function closeModal(){$("#modal").close();}

function modalNewPlayer(id=null){
  const p=id?store.data.players.find(p=>p.id===id):null;
  const group=activeGroup!=="all"?store.data.groups.find(g=>g.id===activeGroup):null;
  modal(p?"Editar jugador":"Agregar jugador",`<form data-form="${p?"edit-player":"add-player"}" ${p?`data-id="${esc(p.id)}"`:""}>
    <div class="field"><label>Nombre</label><input name="name" required minlength="2" maxlength="80" value="${esc(p?.name||"")}" placeholder="Nombre o apodo"/></div>
    ${!p&&group?`<p class="muted small">Se añadirá también al grupo ${esc(group.name)}.</p>`:""}
    ${p&&store.session?.owner?`<label class="check-pill" style="margin-top:15px"><input type="checkbox" name="active" ${p.active!==false?"checked":""}/> Jugador activo</label>`:""}${buttons()}
  </form>`);
}

function modalCleanPlayers(){
  if(!store.session?.owner)return;
  const d=store.data, used=new Set([...d.groups.flatMap(g=>g.memberIds||[]),...d.tournaments.flatMap(t=>t.playerIds||[]),...d.matches.flatMap(m=>[...m.teamA,...m.teamB]),...d.rounds.flatMap(r=>r.rests||[])]);
  const candidates=d.players.filter(p=>!used.has(p.id));
  modal("Limpiar jugadores sin grupo ni torneo",`<form data-form="clean-players"><p>Selecciona únicamente registros de prueba. Los demás se conservarán. Esta operación es definitiva.</p><div class="checkbox-grid">${candidates.map(p=>`<label class="check-pill"><input type="checkbox" name="ids" value="${esc(p.id)}"/>${esc(p.name)}</label>`).join("")||"No hay candidatos."}</div><div class="field"><label>Escribe ELIMINAR para confirmar</label><input name="confirm" required pattern="ELIMINAR"/></div>${buttons("Eliminar seleccionados")}</form>`);
}
function modalNewGroup(){modal("Crear grupo",`<form data-form="new-group"><div class="field"><label>Nombre del club o grupo</label><input name="name" maxlength="80" required placeholder="Ej. Pádel Aragón"/></div>${buttons("Crear grupo")}</form>`);}

function modalEditGroup(id){
  if(!store.session?.owner)return notify("Solo el propietario puede cambiar el nombre.",true);
  const g=store.data.groups.find(g=>g.id===id);
  if(!g)return notify("Grupo no encontrado.",true);
  modal("Editar nombre del grupo",`<form data-form="edit-group" data-id="${esc(g.id)}"><div class="field"><label>Nombre del club o grupo</label><input name="name" required maxlength="80" value="${esc(g.name)}"/></div>${buttons("Guardar cambios")}</form>`);
}

function modalMembers(id){
  const g=store.data.groups.find(g=>g.id===id);
  modal("Miembros · "+g.name,`<form data-form="members" data-id="${esc(g.id)}"><p class="muted small">Selecciona los jugadores que podrán participar en los torneos de este grupo.</p>
    <div class="checkbox-grid">${store.data.players.filter(p=>p.active!==false).map(p=>`<label class="check-pill"><input type="checkbox" name="members" value="${esc(p.id)}" ${g.memberIds.includes(p.id)?"checked":""}/>${esc(p.name)}</label>`).join("")}</div>
    ${buttons("Actualizar miembros")}</form>`);
}

function modalOrganizers(id){
  const g=store.data.groups.find(g=>g.id===id);
  const organizers=store.session?.organizerMap?.[id]||g.organizers||[];
  modal("Organizadores · "+g.name,`<p class="muted small">Estas personas podrán añadir jugadores, elegir miembros, crear torneos y registrar resultados <b>solo de este grupo</b>.</p>
  <form data-form="organizer" data-id="${esc(id)}"><div class="field"><label>Correo de la cuenta de Google</label><input type="email" name="email" required placeholder="persona@gmail.com"/></div>${buttons("Conceder permiso")}</form>
  <hr/><h3>Con acceso</h3>${organizers.length?organizers.map(email=>`<div class="list-row"><span class="list-main">${esc(email)}</span><button class="button button-danger button-sm" data-action="revoke-organizer" data-id="${esc(id)}" data-email="${esc(email)}">Revocar</button></div>`).join(""):'<p class="muted small">Todavía no hay organizadores invitados.</p>'}`);
}

function modalNewTournament(){
  const available=store.data.groups.filter(g=>g.active!==false&&canEditGroup(g.id));
  if(!available.length){notify("Primero crea un grupo o solicita permisos de organizador.",true);return;}
  const chosen=available.find(g=>g.id===activeGroup)||available[0];
  const selector=available.map(g=>`<option value="${esc(g.id)}" ${g.id===chosen.id?"selected":""}>${esc(g.name)}</option>`).join("");
  modal("Nuevo Americano",`<form data-form="new-tournament"><div class="form-grid">
    <div class="field wide"><label>Nombre del torneo</label><input name="name" required maxlength="80" value="Americano de ${esc(chosen.name)}"/></div>
    <div class="field"><label>Grupo</label><select name="groupId" id="tourGroup">${selector}</select></div>
    <div class="field"><label>Fecha</label><input type="date" name="date" value="${today()}" required/></div>
    <div class="field"><label>Canchas simultáneas</label><input type="number" name="courts" value="1" min="1" max="12" required/></div>
    <div class="field"><label>Rondas iniciales</label><input type="number" name="roundCount" value="6" min="1" max="60" required/></div>
    <div class="field"><label>Formato de partido</label><select name="format" id="tourFormat"><option value="firstTo">Primero en llegar a...</option><option value="timed">Por tiempo</option></select></div>
    <div class="field" id="formatAmount"><label>Meta de puntos / juegos</label><input type="number" name="target" value="3" min="1" max="24"/></div>
    <div class="field"><label>Formación de parejas</label><select name="generationMode"><option value="variety">Parejas variadas</option><option value="balanced">Equipos equilibrados por Elo</option></select></div>
    <div class="field wide"><label>Prioridad del torneo</label><select name="priority" id="tourPriority"><option value="balanced" selected>Equilibrado (recomendado)</option><option value="rotation">Máxima rotación</option><option value="rest">Mínima espera</option></select>
    <p class="muted small" id="priorityDescription" style="margin:1px 0 0">${priorityDescriptions.balanced}</p></div>
    <div class="field"><label>Categoría del torneo</label><select name="tier"><option value="social">Amistoso · 1×</option><option value="liga">Liga · 1.5×</option><option value="especial">Especial · 2×</option></select></div>
    <div class="field wide"><label>Participantes (<span id="selectedCount">0</span> seleccionados)</label><div id="tourPlayers" class="checkbox-grid"></div></div>
  </div>${buttons("Crear y generar rondas")}</form>`);
  renderTournamentMembers(chosen.id);
}

function renderTournamentMembers(groupId){
  const g=store.data.groups.find(g=>g.id===groupId);
  const participants=store.data.players.filter(p=>p.active!==false && g?.memberIds.includes(p.id));
  $("#tourPlayers").innerHTML=participants.map(p=>`<label class="check-pill"><input type="checkbox" name="participants" value="${esc(p.id)}" checked/>${esc(p.name)}</label>`).join("")||'<p class="muted">Este grupo aún no tiene miembros. Agrégalos desde Grupos.</p>';
  $("#selectedCount").textContent=participants.length;
}

function modalRounds(tournamentId){
  const t=store.data.tournaments.find(t=>t.id===tournamentId);
  modal("Más rondas · "+t.name,`<form data-form="add-rounds" data-id="${esc(t.id)}"><div class="field"><label>¿Cuántas rondas más?</label><input type="number" name="count" value="3" min="1" max="60" required/></div>
    <p class="muted small">Se considerarán todas las parejas, rivales y descansos que ya se programaron. Las rondas anteriores permanecerán intactas.</p>${buttons("Generar rondas")}</form>`);
}

async function handleSubmit(form){
  const info=new FormData(form),get=name=>String(info.get(name)||"").trim();
  if(form.dataset.form==="personal-profile"){
    const imageFile=info.get("photoFile");
    let photoData=photoRemoved?"":undefined;
    if(imageFile instanceof File&&imageFile.size)photoData=await compressPhoto(imageFile);
    const changes={name:get("name"),age:get("age")===""?null:Number(get("age")),
      showAge:info.has("showAge"),showPhoto:info.has("showPhoto")};
    if(photoData!==undefined)changes.photoData=photoData;
    personalRecord=await store.savePersonalProfile(personalLink.playerId,personalLink.accessToken,changes);
    photoRemoved=false;notify("¡Perfil actualizado!");
  }else if(form.dataset.form==="clean-players"){
    const ids=info.getAll("ids");if(!ids.length)throw new Error("Selecciona al menos un jugador.");
    await store.write("deleteOrphanPlayers",{ids,confirm:get("confirm")});closeModal();notify("Jugadores seleccionados eliminados.");
  }else if(form.dataset.form==="add-player"){
    const groupId=activeGroup;
    const player=await store.write("createPlayer",{name:get("name")});
    if(groupId!=="all"&&canEditGroup(groupId)){
      const g=store.data.groups.find(g=>g.id===groupId);
      await store.write("updateGroup",{id:g.id,memberIds:[...g.memberIds,player.id]});
    }
    closeModal();notify("Jugador guardado.");
  }else if(form.dataset.form==="edit-player"){
    await store.write("updatePlayer",{id:form.dataset.id,name:get("name"),active:info.has("active")});
    closeModal();notify("Jugador actualizado.");
  }else if(form.dataset.form==="new-group"){
    const group=await store.write("createGroup",{name:get("name")});
    activeGroup=group.id;closeModal();notify("Grupo creado.");
  }else if(form.dataset.form==="edit-group"){
    if(!store.session?.owner)throw new Error("Solo el propietario puede cambiar el nombre.");
    if(!get("name"))throw new Error("Escribe un nombre válido.");
    await store.write("updateGroup",{id:form.dataset.id,name:get("name")});
    closeModal();notify("Nombre del grupo actualizado.");
  }else if(form.dataset.form==="members"){
    await store.write("updateGroup",{id:form.dataset.id,memberIds:info.getAll("members")});
    closeModal();notify("Miembros actualizados.");
  }else if(form.dataset.form==="organizer"){
    await store.write("setOrganizer",{groupId:form.dataset.id,email:get("email"),grant:true});
    if(store.session?.organizerMap){
      const list=store.session.organizerMap[form.dataset.id]||[];
      store.session.organizerMap[form.dataset.id]=[...new Set([...list,get("email").toLowerCase()])];
    }
    closeModal();notify("Organizador autorizado.");
  }else if(form.dataset.form==="new-tournament"){
    const playerIds=info.getAll("participants"),courts=Number(get("courts")),count=Number(get("roundCount"));
    const g=store.data.groups.find(g=>g.id===get("groupId"));
    if(playerIds.length<4)throw new Error("Elige al menos cuatro jugadores.");
    if(courts>Math.floor(playerIds.length/4))throw new Error(`Con ${playerIds.length} jugadores puedes ocupar como máximo ${Math.floor(playerIds.length/4)} cancha(s).`);
    const tournament={name:get("name"),groupId:g.id,date:get("date"),playerIds,courts,format:get("format"),
      target:Number(get("target")||3),minutes:Number(get("minutes")||15),tier:get("tier"),generationMode:get("generationMode"),priority:get("priority")};
    const generated=generateRounds({playerIds,courts,count,ratings:getRatings(store.data,"all"),mode:tournament.generationMode,priority:tournament.priority});
    const result=await store.write("createTournament",{tournament,generated});
    closeModal();currentView="torneos";selectedTournament=result.id;notify("Torneo creado con "+count+" rondas.");
  }else if(form.dataset.form==="add-rounds"){
    const t=store.data.tournaments.find(t=>t.id===form.dataset.id);
    const previousRounds=store.data.rounds.filter(r=>r.tournamentId===t.id);
    const previousMatches=store.data.matches.filter(m=>m.tournamentId===t.id);
    const generated=generateRounds({playerIds:t.playerIds,courts:t.courts,count:Number(get("count")),previousRounds,previousMatches,ratings:getRatings(store.data,"all"),mode:t.generationMode||"variety",priority:t.priority||"balanced"});
    await store.write("addRounds",{tournamentId:t.id,generated});
    closeModal();notify("Rondas añadidas sin modificar las anteriores.");
  }else if(form.dataset.form==="score"){
    const t=store.data.tournaments.find(t=>t.id===selectedTournament);
    const a=get("scoreA"),b=get("scoreB");
    if((a==="")!== (b===""))throw new Error("Llena los dos marcadores o borra ambos.");
    if(a!==""&&!isScoreValid(t,a,b))throw new Error(t.format==="firstTo"?`Una pareja debe llegar exactamente a ${t.target}.`:"El resultado no es válido.");
    const payload={matchId:form.dataset.id,scoreA:a===""?null:Number(a),scoreB:b===""?null:Number(b)};
    const match=store.data.matches.find(m=>m.id===payload.matchId);
    if(!match)throw new Error("Partido no encontrado.");
    // Preview only the table, without treating the result as saved or modifying the store.
    const preview=store.data.matches.map(m=>m.id===match.id?{...m,scoreA:payload.scoreA,scoreB:payload.scoreB}:m);
    const table=$("#view .data-table tbody");
    const oldTable=table?.innerHTML;
    if(table)table.innerHTML=standingsFor(t,preview).map((s,i)=>`<tr><td><span class="place ${i===0?"first":""}">${i+1}</span></td><td>${esc(nameById(s.playerId))}</td><td>${s.played}</td><td>${s.won}</td><td><strong>${s.points}</strong></td><td>${s.average.toFixed(2)}</td></tr>`).join("");
    const submit=form.querySelector('button[type="submit"]');
    if(submit){submit.disabled=true;submit.textContent="Guardando…";}
    try{await store.write("saveScore",payload);}catch(error){if(table)table.innerHTML=oldTable;if(submit){submit.disabled=false;submit.textContent="Guardar resultado";}throw error;}
    notify("Resultado guardado y sincronizado.");
  }
}

async function handleAction(target){
  const a=target.dataset.action,id=target.dataset.id;
  switch(a){
    case "leave-profile":
      history.replaceState(null,"",location.pathname+location.search);
      personalLink=null;personalRecord=null;personalError="";render();break;
    case "remove-photo":
      photoRemoved=true;
      $("#profilePhotoPreview").innerHTML=htmlAvatar(personalRecord.name);
      const chosenPhoto=$("#personalPhotoFile");if(chosenPhoto)chosenPhoto.value="";
      const sharePhoto=document.querySelector('[name="showPhoto"]');if(sharePhoto)sharePhoto.checked=false;
      notify("La foto se eliminará cuando guardes los cambios.");break;
    case "create-profile-link":
      if(!confirm(`Se generará un acceso nuevo para ${nameById(id)}. Si ya tenía uno, dejará de funcionar. ¿Continuar?`))break;
      await task(async()=>{
        const result=await store.write("createProfileLink",{playerId:id});
        sharedLink=location.href.split("#")[0]+"#mi-perfil/"+encodeURIComponent(id)+"/"+result.accessToken;
        modal("Acceso de "+nameById(id),`<p>Envía este enlace <b>solamente a ${esc(nameById(id))}</b>, por ejemplo por WhatsApp. Podrá agregar foto, indicar su edad y modificar sus datos sin correo ni contraseña.</p>
          <div class="field"><label>Enlace privado de edición</label><input id="generatedProfileLink" readonly value="${esc(sharedLink)}"/></div>
          <p class="muted small">⚠️ Quien tenga este enlace podrá editar el perfil. Si se comparte por error, genera uno nuevo para invalidar el anterior.</p>
          <div class="row wrap"><button class="button" data-action="copy-profile-link">Copiar enlace</button><button class="button button-outline" data-action="share-profile-link">Compartir</button></div>`);
      });break;
    case "copy-profile-link":
      try{await navigator.clipboard.writeText(sharedLink);notify("Enlace copiado. Envíalo en privado.");}
      catch{const field=$("#generatedProfileLink");field.select();notify("Selecciona y copia el enlace para enviarlo.");}break;
    case "share-profile-link":
      if(navigator.share){
        try{await navigator.share({title:"Tu perfil RALLY",text:"Aquí puedes editar tu perfil de pádel:",url:sharedLink});}
        catch(error){if(error.name!=="AbortError")notify("No se pudo abrir Compartir; prueba Copiar enlace.",true);}
      }else{await handleAction({dataset:{action:"copy-profile-link"}});}break;
    case "navigate":setView(target.dataset.view);break;
    case "back-tournaments":setView("torneos");break;
    case "open-tournament":selectedTournament=id;currentView="torneos";render();window.scrollTo(0,0);break;
    case "choose-group":activeGroup=id;currentView="inicio";render();break;
    case "close-modal":closeModal();break;
    case "add-player":modalNewPlayer();break;
    case "clean-players":modalCleanPlayers();break;
    case "edit-player":modalNewPlayer(id);break;
    case "new-group":modalNewGroup();break;
    case "edit-group":modalEditGroup(id);break;
    case "members-group":modalMembers(id);break;
    case "organizers-group":modalOrganizers(id);break;
    case "new-tournament":modalNewTournament();break;
    case "add-rounds":modalRounds(id);break;
    case "delete-group":
    case "delete-tournament":{
      const group=a==="delete-group",obj=store.data[group?"groups":"tournaments"].find(x=>x.id===id);
      if(!store.session?.owner||!obj)break;
      const count=group?store.data.tournaments.filter(t=>t.groupId===id).length:1;
      const typed=prompt(`Eliminar definitivamente ${obj.name} y ${count} torneo(s), sus rondas y resultados. Los jugadores se conservan. Haz una copia de seguridad antes. Escribe exactamente el nombre para confirmar:`);
      if(typed===null)break;
      if(typed!==obj.name){notify("El nombre no coincide. No se eliminó nada.",true);break;}
      await task(async()=>{await store.write(group?"deleteGroup":"deleteTournament",{id,confirmName:typed});if(group&&activeGroup===id)activeGroup="all";selectedTournament=null;notify("Datos seleccionados eliminados.");});break;
    }
    case "finish-partial":
      if(confirm("¿Cerrar con los partidos registrados? Los pendientes no puntúan. Se actualizará el ranking con lo jugado."))await task(async()=>{
        await store.write("setTournamentStatus",{tournamentId:id,status:"finished",allowPartial:true});notify("Torneo cerrado con lo jugado.");
      });break;
    case "finish-tournament":
      if(confirm("¿Finalizar el torneo y asignar los puntos al ranking histórico?"))await task(async()=>{
        await store.write("setTournamentStatus",{tournamentId:id,status:"finished"});notify("¡Torneo finalizado! Ranking actualizado.");
      });break;
    case "reopen-tournament":
      if(confirm("¿Reabrir el torneo para corregir resultados?"))await task(async()=>{
        await store.write("setTournamentStatus",{tournamentId:id,status:"active"});notify("Torneo reabierto.");
      });break;
    case "revoke-organizer":
      if(confirm(`¿Quitar permisos a ${target.dataset.email}?`))await task(async()=>{
        await store.write("setOrganizer",{groupId:id,email:target.dataset.email,grant:false});
        if(store.session?.organizerMap?.[id])store.session.organizerMap[id]=store.session.organizerMap[id].filter(e=>e!==target.dataset.email);
        closeModal();notify("Permiso revocado.");
      });break;
    case "logout":store.logout();window.google?.accounts?.id?.disableAutoSelect();googleInitialized=false;render();notify("Sesión cerrada.");break;
  }
}

document.addEventListener("click",async event=>{
  const element=event.target.closest("[data-action]");
  if(element && !element.disabled){event.preventDefault();await handleAction(element);}
});
document.addEventListener("submit",event=>{
  if(!event.target.matches("[data-form]"))return;
  event.preventDefault();task(()=>handleSubmit(event.target));
});
document.addEventListener("change",async event=>{
  if(event.target.id==="personalPhotoFile"&&event.target.files?.length){
    try{
      const preview=await compressPhoto(event.target.files[0]);
      const container=$("#profilePhotoPreview");
      if(container)container.innerHTML=`<img class="profile-photo" src="${esc(preview)}" alt="Vista previa de tu foto"/>`;
    }catch(error){event.target.value="";notify(error.message,true);}
  }
  if(event.target.id==="groupSelect"){
    activeGroup=event.target.value;selectedTournament=null;render();
  }
  if(event.target.id==="tourGroup")renderTournamentMembers(event.target.value);
  if(event.target.id==="tourPriority")$("#priorityDescription").textContent=priorityDescriptions[event.target.value]||priorityDescriptions.balanced;
  if(event.target.id==="tourFormat"){
    $("#formatAmount").innerHTML=event.target.value==="timed"
      ?'<label>Duración por partido (minutos)</label><input type="number" name="minutes" value="15" min="5" max="180"/>'
      :'<label>Meta de puntos / juegos</label><input type="number" name="target" value="3" min="1" max="24"/>';
  }
  if(event.target.name==="participants"&&$("#selectedCount"))
    $("#selectedCount").textContent=document.querySelectorAll('#tourPlayers input:checked').length;
});

function showGoogleButton(){
  const container=$("#googleLogin");
  if(store.demo||store.session){container.innerHTML="";return;}
  if(!window.google?.accounts?.id){container.innerHTML='<span class="muted small">Cargando acceso...</span>';return;}
  container.innerHTML="";
  if(!googleInitialized){
    window.google.accounts.id.initialize({client_id:CONFIG.googleClientId,auto_select:false,callback:async response=>{
      await task(async()=>{
        const session=await store.login(response.credential);
        if(!session.canEdit)notify("Cuenta identificada, pero sin permisos de edición.",true);
        else notify("Sesión de organizador iniciada.");
      });
    }});
    googleInitialized=true;
  }
  window.google.accounts.id.renderButton(container,{theme:"filled_black",shape:"pill",size:"medium",text:"signin_with",width:174});
}

async function boot(){
  try{await store.initialize();await loadPersonalLink();}
  catch(error){
    console.error(error);
    $("#view").innerHTML=`<div class="empty"><h2>No se pudo conectar con Google Sheets</h2><p>${esc(error.message)}</p><button class="button" id="reloadPage">Reintentar</button></div>`;
    $("#reloadPage").onclick=()=>location.reload();
  }
  const timer=setInterval(()=>{
    if(!store.demo&&!personalLink&&!document.hidden&&!$("#modal").open&&!working&&!$("#view input:focus")){
      store.refresh().then(()=>{if(!working&&!$("#modal").open&&!$("#view input:focus"))render();}).catch(()=>{});
    }
  },Math.max(CONFIG.refreshSeconds,15)*1000);
  window.addEventListener("pagehide",()=>clearInterval(timer),{once:true});
  if(!store.demo){
    let tries=0;const check=()=>{if(store.session||tries++>35)return;if(window.google?.accounts?.id)showGoogleButton();else setTimeout(check,500);};check();
  }
}
window.addEventListener("hashchange",()=>loadPersonalLink());
boot();
