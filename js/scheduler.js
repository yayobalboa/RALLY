// Generador consciente del historial, las ausencias y los niveles Elo.
// Es un optimizador heurístico: no promete combinaciones matemáticamente
// imposibles cuando hay demasiados partidos o muy pocos participantes.

const key=(a,b)=>[a,b].sort().join("|");
const sample=(a)=>a[Math.floor(Math.random()*a.length)];
const shuffle=(a)=>{const b=[...a];for(let i=b.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[b[i],b[j]]=[b[j],b[i]];}return b;};
export const PRIORITY_WEIGHTS=Object.freeze({
  balanced: Object.freeze({playVariance:50,consecutiveRest:220,partnerRepeat:115,partnerExtra:25,opponentRepeat:13,opponentExtra:3,finalVariance:600}),
  rotation: Object.freeze({playVariance:40,consecutiveRest:80,partnerRepeat:300,partnerExtra:55,opponentRepeat:65,opponentExtra:12,finalVariance:450}),
  rest: Object.freeze({playVariance:75,consecutiveRest:600,partnerRepeat:35,partnerExtra:12,opponentRepeat:5,opponentExtra:1,finalVariance:900}),
});
const pairsForFour=ids=>[
  [[ids[0],ids[1]],[ids[2],ids[3]]],
  [[ids[0],ids[2]],[ids[1],ids[3]]],
  [[ids[0],ids[3]],[ids[1],ids[2]]],
];

function chooseFour(ids, callback, start=0, chosen=[]) {
  if(chosen.length===4){callback(chosen);return;}
  for(let i=start;i<=ids.length-(4-chosen.length);i++)chooseFour(ids,callback,i+1,[...chosen,ids[i]]);
}

function background(playerIds, rounds, matches) {
  const played=Object.fromEntries(playerIds.map(id=>[id,0]));
  const rested=Object.fromEntries(playerIds.map(id=>[id,0]));
  const partner=new Map(), opponent=new Map();
  for(const round of rounds){for(const id of round.rests||[])if(id in rested)rested[id]++;}
  for(const m of matches){
    if(!m.teamA||!m.teamB)continue;
    [...m.teamA,...m.teamB].forEach(id=>{if(id in played)played[id]++;});
    for(const team of [m.teamA,m.teamB]){const k=key(...team);partner.set(k,(partner.get(k)||0)+1);}
    for(const a of m.teamA)for(const b of m.teamB){const k=key(a,b);opponent.set(k,(opponent.get(k)||0)+1);}
  }
  const last=rounds.at(-1);
  return {played,rested,partner,opponent,lastRest:new Set(last?.rests||[])};
}

function scoreCandidate(playerIds, courts, candidate, hist, ratings, mode, priority) {
  const weights=PRIORITY_WEIGHTS[priority];
  const active=candidate.flatMap(m=>[...m.teamA,...m.teamB]);
  if(new Set(active).size!==courts*4)return Infinity;
  const rest=playerIds.filter(id=>!active.includes(id));
  const nextPlays=playerIds.map(id=>hist.played[id]+Number(active.includes(id)));
  const avg=nextPlays.reduce((a,b)=>a+b,0)/nextPlays.length;
  let cost=nextPlays.reduce((s,v)=>s+(v-avg)**2*weights.playVariance,0);
  for(const id of rest){
    if(hist.lastRest.has(id))cost+=weights.consecutiveRest;
    cost+=Math.max(0,1-(hist.played[id]-Math.min(...Object.values(hist.played))))*10;
  }
  for(const m of candidate){
    for(const team of [m.teamA,m.teamB]){
      const used=hist.partner.get(key(...team))||0;
      cost+=used*weights.partnerRepeat + used*used*weights.partnerExtra;
    }
    for(const a of m.teamA)for(const b of m.teamB){
      const met=hist.opponent.get(key(a,b))||0;
      cost+=met*weights.opponentRepeat + met*met*weights.opponentExtra;
    }
    if(mode==="balanced"){
      const a=(Number(ratings[m.teamA[0]]||1500)+Number(ratings[m.teamA[1]]||1500))/2;
      const b=(Number(ratings[m.teamB[0]]||1500)+Number(ratings[m.teamB[1]]||1500))/2;
      cost+=Math.abs(a-b)*1.8;
    }
  }
  return cost;
}

function randomCandidate(ids,courts,hist){
  const restCount=ids.length-courts*4;
  const ranked=shuffle(ids).sort((a,b)=> {
    const pa=hist.played[a]+(hist.lastRest.has(a)?-2.4:0);
    const pb=hist.played[b]+(hist.lastRest.has(b)?-2.4:0);
    return (pa+Math.random()*2)-(pb+Math.random()*2);
  });
  const active=shuffle(ranked.slice(0,ids.length-restCount));
  const teams=[];
  for(let i=0;i<active.length;i+=2)teams.push([active[i],active[i+1]]);
  const shuffledTeams=shuffle(teams);
  return Array.from({length:courts},(_,i)=>({teamA:shuffledTeams[2*i],teamB:shuffledTeams[2*i+1]}));
}

function candidates(ids,courts,hist){
  const out=[];
  if(courts===1&&ids.length<=10){
    chooseFour(ids,group=>pairsForFour(group).forEach(([a,b])=>out.push([{teamA:a,teamB:b}])));
  } else {
    for(let i=0;i<450;i++)out.push(randomCandidate(ids,courts,hist));
  }
  return out;
}

function singleRound(ids,courts,rounds,matches,ratings,mode,priority,randomness){
  const hist=background(ids,rounds,matches);
  const options=candidates(ids,courts,hist);
  let best=null,bestCost=Infinity;
  for(const option of options){
    const cost=scoreCandidate(ids,courts,option,hist,ratings,mode,priority)+Math.random()*randomness;
    if(cost<bestCost){best=option;bestCost=cost;}
  }
  return {matches:best,rests:ids.filter(id=>!best.flatMap(m=>[...m.teamA,...m.teamB]).includes(id)),cost:bestCost};
}

export function generateRounds({playerIds,courts=1,count=3,previousRounds=[],previousMatches=[],ratings={},mode="variety",priority="balanced"}) {
  const ids=[...new Set(playerIds)];
  if(ids.length<4||!Number.isInteger(courts)||courts<1||courts>Math.floor(ids.length/4))throw new Error("Cantidad de participantes o canchas incompatible.");
  if(!Number.isInteger(count)||count<1||count>60)throw new Error("Genera entre 1 y 60 rondas a la vez.");
  if(!Object.hasOwn(PRIORITY_WEIGHTS,priority))throw new Error("Prioridad del torneo inválida.");
  const attempts=ids.length<=10?24:10;
  let winner=null,winnerCost=Infinity;
  for(let trial=0;trial<attempts;trial++){
    let rounds=previousRounds.map(r=>({...r}));
    let matches=previousMatches.map(m=>({...m}));
    let cost=0;
    const generated=[];
    for(let i=0;i<count;i++){
      const candidate=singleRound(ids,courts,rounds,matches,ratings,mode,priority,trial?16:0);
      const number=rounds.length?Math.max(...rounds.map(r=>r.number))+1:1;
      const round={id:crypto.randomUUID(),number,rests:candidate.rests};
      const nextMatches=candidate.matches.map((m,idx)=>({
        id:crypto.randomUUID(), roundId:round.id, roundNumber:number, court:idx+1,
        teamA:m.teamA,teamB:m.teamB,scoreA:null,scoreB:null,
      }));
      generated.push({round,matches:nextMatches});
      rounds.push(round);matches.push(...nextMatches);
      cost+=candidate.cost;
    }
    const bg=background(ids,rounds,matches);
    const plays=Object.values(bg.played);
    cost+=PRIORITY_WEIGHTS[priority].finalVariance*(Math.max(...plays)-Math.min(...plays))**2;
    if(cost<winnerCost){winner=generated;winnerCost=cost;}
  }
  return winner;
}
