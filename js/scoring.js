export const RANK_POINTS = [100, 70, 50, 35, 25, 20, 15, 12, 10, 8, 6, 5, 4, 3, 2, 1];
export const TIERS = { social: 1, liga: 1.5, especial: 2 };

export function isScoreValid(tournament, a, b) {
  if (!Number.isInteger(Number(a)) || !Number.isInteger(Number(b))) return false;
  if (a === "" || b === "" || a === null || b === null) return false;
  const x = Number(a), y = Number(b);
  if (x < 0 || y < 0 || x > 999 || y > 999) return false;
  if (tournament.format === "timed") return true;
  return (x === tournament.target && y < tournament.target) ||
         (y === tournament.target && x < tournament.target);
}

export function standingsFor(tournament, matches) {
  const rows = Object.fromEntries(tournament.playerIds.map(id => [id, {
    playerId: id, played: 0, won: 0, lost: 0, drawn: 0,
    points: 0, against: 0, differential: 0, average: 0,
  }]));
  for (const match of matches.filter(m => m.tournamentId === tournament.id)) {
    if (!isScoreValid(tournament, match.scoreA, match.scoreB)) continue;
    const sa = Number(match.scoreA), sb = Number(match.scoreB);
    [[match.teamA, sa, sb], [match.teamB, sb, sa]].forEach(([team, forPts, against]) => {
      team.forEach(id => {
        const row = rows[id];
        if (!row) return;
        row.played++;
        row.points += forPts;
        row.against += against;
        row.won += Number(forPts > against);
        row.lost += Number(forPts < against);
        row.drawn += Number(forPts === against);
      });
    });
  }
  return Object.values(rows).map(row => ({
    ...row, differential: row.points - row.against,
    average: row.played ? row.points / row.played : 0,
  })).sort((a,b) => b.average - a.average || b.won - a.won || b.differential - a.differential || a.playerId.localeCompare(b.playerId));
}

export function historicalRanking(data, groupId="all", now=new Date()) {
  const cutoff = new Date(now.getTime() - 52 * 7 * 864e5);
  const scores = new Map();
  for (const tournament of data.tournaments) {
    if (tournament.status !== "finished") continue;
    if (groupId !== "all" && tournament.groupId !== groupId) continue;
    const date = new Date(`${tournament.date}T12:00:00`);
    if (!(date >= cutoff && date <= now)) continue;
    const list = standingsFor(tournament, data.matches);
    list.forEach((p,index) => {
      if (!p.played) return;
      const sameAsPrior=index>0 && p.average===list[index-1].average &&
        p.won===list[index-1].won && p.differential===list[index-1].differential;
      const position=sameAsPrior?(list[index-1]._sharedPosition||index):index+1;
      p._sharedPosition=position;
      const value = Math.round((RANK_POINTS[Math.min(position-1, RANK_POINTS.length - 1)] || 1) * (TIERS[tournament.tier] || 1));
      const arr = scores.get(p.playerId) || [];
      arr.push({ tournamentId: tournament.id, points: value, date: tournament.date, rank: position });
      scores.set(p.playerId, arr);
    });
  }
  const eligible = groupId === "all" ? data.players : data.players.filter(p => data.groups.find(g => g.id === groupId)?.memberIds.includes(p.id));
  return eligible.map(player => {
    const results = (scores.get(player.id) || []).sort((a,b) => b.points-a.points).slice(0,22);
    return { playerId: player.id, name: player.name, points: results.reduce((n,r)=>n+r.points,0), tournaments: results.length, results };
  }).sort((a,b) => b.points-a.points || b.tournaments-a.tournaments || a.name.localeCompare(b.name,"es"));
}

export function getRatings(data, groupId="all") {
  const ratings = Object.fromEntries(data.players.map(p => [p.id, 1500]));
  const tournaments = [...data.tournaments].sort((a,b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  for (const tournament of tournaments) {
    if (groupId !== "all" && tournament.groupId !== groupId) continue;
    const matches = data.matches.filter(m => m.tournamentId === tournament.id)
      .sort((a,b) => (a.roundNumber-b.roundNumber) || (a.court-b.court));
    for (const m of matches) {
      if (!isScoreValid(tournament, m.scoreA, m.scoreB)) continue;
      const avA = (ratings[m.teamA[0]] + ratings[m.teamA[1]])/2;
      const avB = (ratings[m.teamB[0]] + ratings[m.teamB[1]])/2;
      const expectedA = 1/(1+Math.pow(10,(avB-avA)/400));
      const resultA = m.scoreA === m.scoreB ? 0.5 : m.scoreA > m.scoreB ? 1 : 0;
      const delta = 24*(resultA-expectedA);
      m.teamA.forEach(id => {ratings[id] = Math.round((ratings[id] + delta)*100)/100;});
      m.teamB.forEach(id => {ratings[id] = Math.round((ratings[id] - delta)*100)/100;});
    }
  }
  return ratings;
}

export function playerHistory(data, id, groupId="all") {
  const tours = data.tournaments.filter(t => groupId === "all" || t.groupId === groupId);
  const tourIds = new Set(tours.map(t=>t.id));
  const matches = data.matches.filter(m => tourIds.has(m.tournamentId) && [...m.teamA,...m.teamB].includes(id));
  let played=0, won=0, points=0;
  for (const m of matches) {
    const t = tours.find(t=>t.id===m.tournamentId);
    if (!isScoreValid(t,m.scoreA,m.scoreB)) continue;
    const first=m.teamA.includes(id), own=Number(first?m.scoreA:m.scoreB), theirs=Number(first?m.scoreB:m.scoreA);
    played++; won+=Number(own>theirs); points+=own;
  }
  return { played,won,points,percent:played?Math.round(won/played*100):0 };
}
