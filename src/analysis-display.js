import {Chess} from 'chess.js';
export function wdlPercentages(move) {
 const counts=['white','draws','black'].map(k=>Math.max(0,Number(move[k])||0));
 const total=counts.reduce((a,b)=>a+b,0);if(!total)return [0,0,0];
 const raw=counts.map(n=>100*n/total),rounded=raw.map(Math.floor);
 const order=raw.map((n,i)=>({i,remainder:n-rounded[i]})).sort((a,b)=>b.remainder-a.remainder||a.i-b.i);
 const missing=100-rounded.reduce((a,b)=>a+b,0);
 for(let i=0;i<missing;i++)rounded[order[i].i]++;
 return rounded;
}
export function variationText(fen,pv,maxPlies=16) {
 const chess=new Chess(fen),parts=[];
 for(const uci of (pv||[]).slice(0,maxPlies)){
  if(!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci))break;
  const turn=chess.turn(),number=chess.fen().split(' ')[5];
  try {const m=chess.move({from:uci.slice(0,2),to:uci.slice(2,4),promotion:uci[4]});if(!m)break;
   parts.push(`${turn==='w'?number+'. ':parts.length===0?number+'... ':''}${m.san}`);
  }catch{break;}
 }
 return parts.join(' ');
}
