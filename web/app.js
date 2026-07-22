const canvas = document.querySelector('#chart');
const ctx = canvas.getContext('2d');
const volumeCanvas = document.querySelector('#volume-chart');
const volumeCtx = volumeCanvas.getContext('2d');
const studyCanvases={rsi:document.querySelector('#rsi-chart'),macd:document.querySelector('#macd-chart'),atr:document.querySelector('#atr-chart'),adx:document.querySelector('#adx-chart')};
const ui = Object.fromEntries(['score','streak','bankroll','stake','round-label','market-label','loading','result','result-content','instruction','short','long','next','ma','bollinger','start-screen','start-form','start-game','nickname','nickname-error','player-label','random-nickname','view-leaderboard','leaderboard-screen','leaderboard-content','close-leaderboard','refresh-leaderboard'].map(id => [id, document.querySelector(`#${id}`)]));
const names = { sp500:'S&P 500', kospi:'KOSPI' };
const START_BANKROLL=10000000, BANKRUPT_LIMIT=3000000, MAX_ROUNDS=10;
let markets, round, wins=0, played=0, streak=0, bestStreak=0, points=0, bankroll=START_BANKROLL, allocation=.5, activeStudy='rsi';
let studyUsage={rsi:0,macd:0,atr:0,adx:0};
const usedRounds=new Set();
let playerName='';
let scoreSubmitted=false;
let submittedScoreId=null;
function escapeHTML(value){return value.replace(/[&<>'"]/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[ch]))}
const nicknameAdjectives=['해맑은','용감한','느긋한','재빠른','엉뚱한','든든한','반짝이는','차분한','신나는','당당한','영리한','포근한','씩씩한','유쾌한','꼼꼼한','대담한'];
const nicknameNouns=['감자','고래','토끼','여우','참새','수달','호두','두부','문어','판다','오리','호랑이','너구리','펭귄','도토리','복숭아'];
function randomNickname(){const adjective=nicknameAdjectives[Math.floor(Math.random()*nicknameAdjectives.length)],noun=nicknameNouns[Math.floor(Math.random()*nicknameNouns.length)],number=Math.floor(Math.random()*90)+10;return`${adjective}${noun}${number}`}
function setRandomNickname(){ui.nickname.value=randomNickname();ui['nickname-error'].textContent='';ui.nickname.select()}
const won=new Intl.NumberFormat('ko-KR',{style:'currency',currency:'KRW',maximumFractionDigits:0});

function sizeCanvas(c){const dpr=devicePixelRatio||1,r=c.getBoundingClientRect();if(!r.width)return;c.width=r.width*dpr;c.height=r.height*dpr;c.getContext('2d').setTransform(dpr,0,0,dpr,0,0)}
function fitCanvas(){ [canvas,volumeCanvas,...Object.values(studyCanvases)].forEach(sizeCanvas); if(round) draw(round.visible,round.revealed?round.future:[]); }
addEventListener('resize', fitCanvas);

function movingAverage(rows, period){ return rows.map((_,i)=>i<period-1?null:rows.slice(i-period+1,i+1).reduce((s,d)=>s+d.c,0)/period); }
function bollinger(rows, period=20){return rows.map((_,i)=>{if(i<period-1)return null;const xs=rows.slice(i-period+1,i+1).map(d=>d.c),mean=xs.reduce((a,b)=>a+b,0)/period,sd=Math.sqrt(xs.reduce((s,v)=>s+(v-mean)**2,0)/period);return [mean+2*sd,mean-2*sd]})}
function line(values,x,y,color,width=2){ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();let active=false;values.forEach((v,i)=>{if(v==null)return;active?ctx.lineTo(x(i),y(v)):ctx.moveTo(x(i),y(v));active=true});ctx.stroke()}
function indicatorValues(calculator, future){const source=[...round.indicatorHistory,...future];return calculator(source).slice(-round.visible.length-future.length)}
function ema(values,period){const k=2/(period+1),out=[];let last=values[0];values.forEach((v,i)=>{last=i?v*k+last*(1-k):v;out.push(last)});return out}
function rsiValues(rows,period=14){const out=Array(rows.length).fill(null);let gain=0,loss=0;for(let i=1;i<rows.length;i++){const d=rows[i].c-rows[i-1].c,g=Math.max(d,0),l=Math.max(-d,0);if(i<=period){gain+=g;loss+=l;if(i===period){gain/=period;loss/=period;out[i]=loss?100-100/(1+gain/loss):100}}else{gain=(gain*(period-1)+g)/period;loss=(loss*(period-1)+l)/period;out[i]=loss?100-100/(1+gain/loss):100}}return out}
function macdValues(rows){const closes=rows.map(d=>d.c),fast=ema(closes,12),slow=ema(closes,26),macd=fast.map((v,i)=>v-slow[i]),signal=ema(macd,9);return macd.map((v,i)=>({macd:v,signal:signal[i],hist:v-signal[i]}))}
function atrValues(rows,period=14){const tr=rows.map((d,i)=>i?Math.max(d.h-d.l,Math.abs(d.h-rows[i-1].c),Math.abs(d.l-rows[i-1].c)):d.h-d.l),out=Array(rows.length).fill(null);let avg=tr.slice(0,period).reduce((a,b)=>a+b,0)/period;out[period-1]=avg;for(let i=period;i<tr.length;i++){avg=(avg*(period-1)+tr[i])/period;out[i]=avg}return out}
function adxValues(rows,period=14){const out=Array(rows.length).fill(null),tr=[],plus=[],minus=[];for(let i=1;i<rows.length;i++){const up=rows[i].h-rows[i-1].h,down=rows[i-1].l-rows[i].l;tr.push(Math.max(rows[i].h-rows[i].l,Math.abs(rows[i].h-rows[i-1].c),Math.abs(rows[i].l-rows[i-1].c)));plus.push(up>down&&up>0?up:0);minus.push(down>up&&down>0?down:0)}if(tr.length<period)return out;let atr=tr.slice(0,period).reduce((a,b)=>a+b,0),ps=plus.slice(0,period).reduce((a,b)=>a+b,0),ms=minus.slice(0,period).reduce((a,b)=>a+b,0),dx=[];for(let i=period-1;i<tr.length;i++){if(i>=period){atr=atr-atr/period+tr[i];ps=ps-ps/period+plus[i];ms=ms-ms/period+minus[i]}const p=atr?100*ps/atr:0,m=atr?100*ms/atr:0;dx.push({index:i+1,p,m,d:p+m?100*Math.abs(p-m)/(p+m):0})}if(dx.length<period)return out;let adx=dx.slice(0,period).reduce((s,v)=>s+v.d,0)/period;dx.forEach((v,i)=>{if(i===period-1)out[v.index]={adx,plus:v.p,minus:v.m};else if(i>=period){adx=(adx*(period-1)+v.d)/period;out[v.index]={adx,plus:v.p,minus:v.m}}});return out}

function draw(rows, future=[]){
  const w=canvas.clientWidth,h=canvas.clientHeight,p={l:56,r:22,t:25,b:35}; ctx.clearRect(0,0,w,h);
  const all=[...rows,...future], min=Math.min(...all.map(x=>x.l)), max=Math.max(...all.map(x=>x.h));
  const x=i=>p.l+i*(w-p.l-p.r)/(all.length-1), y=v=>p.t+(max-v)*(h-p.t-p.b)/(max-min);
  ctx.strokeStyle='#b2b0a8';ctx.lineWidth=1;ctx.font='10px ui-monospace';ctx.fillStyle='#66645e';
  for(let i=0;i<5;i++){const yy=p.t+i*(h-p.t-p.b)/4;ctx.beginPath();ctx.moveTo(p.l,yy);ctx.lineTo(w-p.r,yy);ctx.stroke();ctx.fillText((max-i*(max-min)/4).toFixed(0),6,yy+3)}
  all.forEach((d,i)=>{const up=d.c>=d.o;ctx.strokeStyle=up?'#657f00':'#bf3025';ctx.fillStyle=up?'#d9ff3f':'#ff5c4d';ctx.beginPath();ctx.moveTo(x(i),y(d.h));ctx.lineTo(x(i),y(d.l));ctx.stroke();const bw=Math.max(3,(w-p.l-p.r)/all.length*.58);ctx.fillRect(x(i)-bw/2,Math.min(y(d.o),y(d.c)),bw,Math.max(2,Math.abs(y(d.o)-y(d.c))))});
  if(ui.ma.checked){line(indicatorValues(v=>movingAverage(v,20),future),x,y,'#1467d8',2.2);line(indicatorValues(v=>movingAverage(v,60),future),x,y,'#7d3fc0',2.2)}
  if(ui.bollinger.checked){const bands=indicatorValues(v=>bollinger(v),future);line(bands.map(v=>v?.[0]??null),x,y,'#786f62',1.4);line(bands.map(v=>v?.[1]??null),x,y,'#786f62',1.4)}
  if(future.length){const split=x(rows.length-.5);ctx.strokeStyle='#10100f';ctx.setLineDash([6,5]);ctx.beginPath();ctx.moveTo(split,p.t);ctx.lineTo(split,h-p.b);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle='#10100f';ctx.fillText('REVEAL',split+7,p.t+12)}
  drawVolume(all,rows.length,future.length>0);
  drawStudies(future);
}

function drawVolume(rows,visibleLength,revealed){const w=volumeCanvas.clientWidth,h=volumeCanvas.clientHeight,p={l:56,r:22,t:9,b:18};volumeCtx.clearRect(0,0,w,h);const max=Math.max(...rows.map(d=>d.v||0),1),step=(w-p.l-p.r)/rows.length,bw=Math.max(2,step*.62);rows.forEach((d,i)=>{volumeCtx.fillStyle=d.c>=d.o?'#8fa919':'#cf453a';const bh=(d.v||0)/max*(h-p.t-p.b);volumeCtx.fillRect(p.l+i*step+(step-bw)/2,h-p.b-bh,bw,bh)});if(revealed){const split=p.l+(visibleLength-.5)*step;volumeCtx.strokeStyle='#10100f';volumeCtx.setLineDash([5,4]);volumeCtx.beginPath();volumeCtx.moveTo(split,p.t);volumeCtx.lineTo(split,h-p.b);volumeCtx.stroke();volumeCtx.setLineDash([])}}

function plotStudy(canvas,series,min,max,guides=[]){const c=canvas.getContext('2d'),w=canvas.clientWidth,h=canvas.clientHeight,p={l:56,r:22,t:10,b:18},x=i=>p.l+i*(w-p.l-p.r)/(series.length-1),y=v=>p.t+(max-v)*(h-p.t-p.b)/(max-min);c.clearRect(0,0,w,h);c.font='9px ui-monospace';guides.forEach(g=>{c.strokeStyle=g.color||'#aaa79e';c.setLineDash([4,4]);c.beginPath();c.moveTo(p.l,y(g.value));c.lineTo(w-p.r,y(g.value));c.stroke();c.setLineDash([]);c.fillStyle='#66645e';c.fillText(g.label??g.value,6,y(g.value)+3)});return{x,y,c,w,h,p}}
function strokeStudy(plot,values,color,width=1.8,dash=[]){const {c,x,y}=plot;c.strokeStyle=color;c.lineWidth=width;c.setLineDash(dash);c.beginPath();let active=false;values.forEach((v,i)=>{if(v==null){active=false;return}active?c.lineTo(x(i),y(v)):c.moveTo(x(i),y(v));active=true});c.stroke();c.setLineDash([])}
function studyData(future){return{rsi:indicatorValues(v=>rsiValues(v),future),macd:indicatorValues(v=>macdValues(v),future),atr:indicatorValues(v=>atrValues(v),future),adx:indicatorValues(v=>adxValues(v),future)}}
function lastValid(values){return [...values].reverse().find(v=>v!=null)}
function updateStudyValues(data){const r=lastValid(data.rsi),m=lastValid(data.macd),a=lastValid(data.atr),d=lastValid(data.adx),price=round.visible.at(-1).c;document.querySelector('#rsi-value').textContent=r==null?'—':r.toFixed(1);document.querySelector('#macd-value').textContent=m==null?'—':m.hist>=0?'상승':'하락';document.querySelector('#atr-value').textContent=a==null?'—':`${(a/price*100).toFixed(2)}%`;document.querySelector('#adx-value').textContent=d==null?'—':d.adx.toFixed(1)}
function drawStudies(future){const data=studyData(future);updateStudyValues(data);const id=activeStudy,values=data[id],canvas=studyCanvases[id];if(id==='rsi'){const plot=plotStudy(canvas,values,0,100,[{value:70,label:'70'},{value:50,label:'50'},{value:30,label:'30'}]);strokeStudy(plot,values,'#1467d8',2)}else if(id==='macd'){const extent=Math.max(...values.flatMap(v=>[Math.abs(v.macd),Math.abs(v.signal),Math.abs(v.hist)]),.001),plot=plotStudy(canvas,values,-extent,extent,[{value:0,label:'0'}]),step=(plot.w-plot.p.l-plot.p.r)/values.length;values.forEach((v,i)=>{plot.c.fillStyle=v.hist>=0?'#8fa919':'#cf453a';const yy=plot.y(v.hist),zero=plot.y(0);plot.c.fillRect(plot.p.l+i*step,Math.min(yy,zero),Math.max(1,step*.55),Math.abs(zero-yy))});strokeStudy(plot,values.map(v=>v.macd),'#1467d8',2);strokeStudy(plot,values.map(v=>v.signal),'#d56d12',1.7)}else if(id==='atr'){const max=Math.max(...values.filter(v=>v!=null),1)*1.12,plot=plotStudy(canvas,values,0,max);strokeStudy(plot,values,'#7d3fc0',2)}else{const plot=plotStudy(canvas,values,0,100,[{value:25,label:'25'},{value:20,label:'20'}]);strokeStudy(plot,values.map(v=>v?.adx??null),'#10100f',3.2);strokeStudy(plot,values.map(v=>v?.plus??null),'#657f00',2);strokeStudy(plot,values.map(v=>v?.minus??null),'#bf3025',2,[7,4])}}

function multiplier(){return streak>=5?1.5:streak>=3?1.2:1}
function updateGameUI(){ui.bankroll.textContent=won.format(bankroll);ui.score.textContent=`RECORD ${wins} / ${played}`;ui.streak.textContent=`STREAK ${streak} · ×${multiplier().toFixed(1)} · ${points} PTS`;ui.stake.textContent=`${won.format(bankroll*allocation)} 투자`}
function insight(){const data=studyData([]),price=round.visible.at(-1).c;if(activeStudy==='rsi'){const v=lastValid(data.rsi);return v>70?`RSI ${v.toFixed(1)}로 과매수 구간이었지만 강한 추세에서는 오래 유지될 수 있습니다.`:v<30?`RSI ${v.toFixed(1)}로 과매도 구간이었습니다. 반등 가능성과 하락 추세 지속을 함께 살펴야 합니다.`:`RSI ${v.toFixed(1)}로 중립 구간이어서 방향 신호가 강하지 않았습니다.`}if(activeStudy==='macd'){const v=lastValid(data.macd);return `MACD 히스토그램이 ${v.hist>=0?'양수로 상승 모멘텀이 우세':'음수로 하락 모멘텀이 우세'}했습니다.`}if(activeStudy==='atr'){const v=lastValid(data.atr);return `ATR은 가격의 ${(v/price*100).toFixed(2)}%였습니다. 이는 방향이 아니라 당시 평균 변동폭을 뜻합니다.`}const v=lastValid(data.adx);return `ADX ${v.adx.toFixed(1)}로 ${v.adx>=25?'추세가 강한':'추세가 약하거나 횡보에 가까운'} 구간이며, ${v.plus>=v.minus?'+DI 상승':'−DI 하락'} 방향이 우세했습니다.`}

function percentile(values,p){const sorted=[...values].sort((a,b)=>a-b),i=Math.floor((sorted.length-1)*p);return sorted[i]}
function buildCandidates(rows){const candidates=[];for(let end=119;end<=rows.length-5;end++){const view=rows.slice(end-60,end),recent=view.slice(-20),closes=recent.map(d=>d.c),returns=closes.slice(1).map((v,i)=>Math.abs(v/closes[i]-1)),volatility=returns.reduce((a,b)=>a+b,0)/Math.max(returns.length,1),range=Math.max(...view.map(d=>d.h))/Math.min(...view.map(d=>d.l))-1,trend=Math.abs(view.at(-1).c/view[0].c-1),baseVolume=view.slice(-25,-5).reduce((s,d)=>s+(d.v||0),0)/20,recentVolume=view.slice(-5).reduce((s,d)=>s+(d.v||0),0)/5,volumeShift=baseVolume?Math.abs(Math.log(Math.max(recentVolume,1)/baseVolume)):0,futureMove=Math.abs(rows[end+4].c/view.at(-1).c-1),excitement=volatility*2+range*.35+trend*.35+volumeShift*.012;candidates.push({end,excitement,futureMove})}const exciteCut=percentile(candidates.map(x=>x.excitement),.48),moveCut=percentile(candidates.map(x=>x.futureMove),.38),selected=candidates.filter(x=>x.excitement>=exciteCut&&x.futureMove>=moveCut);return selected.length>=50?selected:candidates.sort((a,b)=>b.excitement-a.excitement).slice(0,Math.max(50,Math.floor(candidates.length*.4)))}
function pickCandidate(key){const available=markets[key].candidates.filter(x=>!usedRounds.has(`${key}:${x.end}`)),pool=available.length?available:markets[key].candidates,total=pool.reduce((s,x)=>s+x.excitement,0);let target=Math.random()*total;for(const item of pool){target-=item.excitement;if(target<=0){usedRounds.add(`${key}:${item.end}`);return item}}return pool.at(-1)}

function newRound(){
  if(played>=MAX_ROUNDS||bankroll<=BANKRUPT_LIMIT){endGame();return}
  const keys=Object.keys(markets), key=keys[Math.floor(Math.random()*keys.length)], rows=markets[key].rows;
  const end=pickCandidate(key).end;
  round={key,source:markets[key].source,visible:rows.slice(end-60,end),indicatorHistory:rows.slice(end-119,end),future:rows.slice(end,end+5),revealed:false};
  ui['round-label'].textContent=`ROUND ${played+1} / ${MAX_ROUNDS}`; ui['market-label'].textContent='MARKET HIDDEN';
  ui.result.hidden=true;ui.next.hidden=true;ui.next.textContent='다음 라운드 →';ui.next.onclick=newRound;ui.short.disabled=false;ui.long.disabled=false;document.querySelectorAll('.allocation-btn').forEach(x=>x.disabled=false);ui.instruction.innerHTML='비중과 방향을 선택해<br>5거래일 뒤를 예측하세요';updateGameUI();draw(round.visible);
}

function choose(side){
  const entry=round.visible.at(-1).c, exit=round.future.at(-1).c, marketReturn=(exit/entry-1)*100, pnl=side==='long'?marketReturn:-marketReturn, correct=pnl>0,stake=bankroll*allocation,profit=stake*pnl/100;
  played++;studyUsage[activeStudy]++;if(correct){wins++;streak++;bestStreak=Math.max(bestStreak,streak);points+=Math.round(100*allocation*multiplier())}else streak=0;bankroll=Math.max(0,bankroll+profit);updateGameUI();
  ui.short.disabled=true;ui.long.disabled=true;document.querySelectorAll('.allocation-btn').forEach(x=>x.disabled=true);
  const date=new Date(round.visible.at(-1).t*1000).toLocaleDateString('ko-KR',{year:'numeric',month:'long',day:'numeric'});
  ui['market-label'].textContent=`${names[round.key]} · ${date}`;
  ui['result-content'].innerHTML=`<span>${names[round.key]} · ${round.source==='demo'?'DEMO DATA':'HISTORICAL DATA'}</span><strong>${correct?'CORRECT':'WRONG'}</strong><span>시장 ${marketReturn>=0?'+':''}${marketReturn.toFixed(2)}% · 포지션 ${pnl>=0?'+':''}${pnl.toFixed(2)}%</span><span class="money">${profit>=0?'+':''}${won.format(profit)} · 비중 ${allocation*100}%</span><span class="insight">${insight()}</span>`;
  round.revealed=true;ui.result.hidden=false;ui.next.hidden=false;ui.next.textContent=played>=MAX_ROUNDS||bankroll<=BANKRUPT_LIMIT?'최종 결과 보기 →':'다음 라운드 →';ui.instruction.textContent=correct?'방향을 맞혔습니다.':'반대 방향으로 움직였습니다.';draw(round.visible,round.future);
}

function gradeFor(returnRate,accuracy){if(returnRate>=10&&accuracy>=.6)return'S';if(returnRate>=3)return'A';if(returnRate>=0)return'B';if(returnRate>=-15)return'C';return'D'}
function endGame(){const returnRate=(bankroll/START_BANKROLL-1)*100,accuracy=played?wins/played:0,grade=gradeFor(returnRate,accuracy),favorite=Object.entries(studyUsage).sort((a,b)=>b[1]-a[1])[0][0].toUpperCase(),bankrupt=bankroll<=BANKRUPT_LIMIT;ui['round-label'].textContent='GAME OVER';ui['market-label'].textContent=bankrupt?'RISK LIMIT REACHED':'10 ROUNDS COMPLETE';ui['result-content'].innerHTML=`<span>${escapeHTML(playerName)} · ${bankrupt?'자금 방어선에 도달했습니다':'모든 라운드를 완료했습니다'}</span><strong>GRADE ${grade}</strong><span>최종 자산 ${won.format(bankroll)} · 수익률 ${returnRate>=0?'+':''}${returnRate.toFixed(2)}%</span><span class="money">적중률 ${(accuracy*100).toFixed(0)}% · 최고 ${bestStreak}연승 · ${points} PTS</span><span class="insight">가장 많이 확인한 지표: ${favorite}</span><span id="save-status" class="save-status">점수를 저장하는 중…</span>`;ui.result.hidden=false;ui.short.disabled=true;ui.long.disabled=true;document.querySelectorAll('.allocation-btn').forEach(x=>x.disabled=true);ui.instruction.textContent='한 게임이 끝났습니다.';ui.next.hidden=false;ui.next.textContent='↻ 다시 도전';ui.next.onclick=resetGame;if(!scoreSubmitted)submitScore(favorite)}
async function submitScore(favorite){scoreSubmitted=true;const status=document.querySelector('#save-status');try{const response=await fetch('/api/scores',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nickname:playerName,points,finalBankroll:Math.round(bankroll),wins,rounds:played,bestStreak,favoriteIndicator:favorite})});if(!response.ok)throw Error(response.status);const saved=await response.json();submittedScoreId=saved.id;status.textContent='점수가 저장되었습니다.';await showLeaderboard(submittedScoreId)}catch{scoreSubmitted=false;status.textContent='점수를 저장하지 못했습니다.'}}
function resetGame(){wins=0;played=0;streak=0;bestStreak=0;points=0;bankroll=START_BANKROLL;allocation=.5;scoreSubmitted=false;submittedScoreId=null;studyUsage={rsi:0,macd:0,atr:0,adx:0};usedRounds.clear();document.querySelectorAll('.allocation-btn').forEach(btn=>btn.classList.toggle('active',Number(btn.dataset.allocation)===allocation));updateGameUI();newRound()}

async function showLeaderboard(highlightId=submittedScoreId){ui['leaderboard-screen'].hidden=false;ui['leaderboard-content'].innerHTML='<p>순위를 불러오는 중…</p>';try{const response=await fetch('/api/leaderboard?limit=10');if(!response.ok)throw Error(response.status);const rows=await response.json();if(!rows.length){ui['leaderboard-content'].innerHTML='<p>아직 등록된 기록이 없습니다.<br>첫 번째 순위의 주인공이 되어보세요!</p>';return}ui['leaderboard-content'].innerHTML=`<table class="leaderboard-table"><thead><tr><th class="rank">순위</th><th>플레이어</th><th>PTS</th><th class="mobile-hide">최종 자산</th><th>등급</th></tr></thead><tbody>${rows.map(row=>`<tr class="${row.id===highlightId?'me ':''}${row.rank<=3?`podium-${row.rank}`:''}"><td class="rank">${row.rank}</td><td>${escapeHTML(row.nickname)}${row.id===highlightId?' · ME':''}</td><td><strong>${row.points}</strong></td><td class="mobile-hide">${won.format(row.final_bankroll)}</td><td>${row.grade}</td></tr>`).join('')}</tbody></table>`}catch{ui['leaderboard-content'].innerHTML='<p>순위표를 불러오지 못했습니다.<br>잠시 후 다시 시도해 주세요.</p>'}}

ui.long.onclick=()=>choose('long');ui.short.onclick=()=>choose('short');ui.next.onclick=newRound;
ui['start-form'].onsubmit=e=>{e.preventDefault();const name=ui.nickname.value.trim();if(!/^[\p{L}\p{N}_-]{2,12}$/u.test(name)){ui['nickname-error'].textContent='2~12자의 한글, 영문, 숫자, _, -만 사용할 수 있어요.';return}playerName=name;ui['player-label'].textContent=`PLAYER · ${playerName}`;ui['start-screen'].hidden=true;fitCanvas();newRound()};
ui.nickname.oninput=()=>{ui['nickname-error'].textContent=''};
ui['random-nickname'].onclick=setRandomNickname;
setRandomNickname();
ui['view-leaderboard'].onclick=()=>showLeaderboard(null);
ui['close-leaderboard'].onclick=()=>{ui['leaderboard-screen'].hidden=true};
ui['refresh-leaderboard'].onclick=()=>showLeaderboard();
['ma','bollinger'].forEach(id=>ui[id].onchange=()=>round&&draw(round.visible,round.revealed?round.future:[]));
document.querySelectorAll('.study-tab').forEach(tab=>tab.onclick=()=>{activeStudy=tab.dataset.study;document.querySelectorAll('.study-tab').forEach(x=>x.classList.toggle('active',x===tab));Object.keys(studyCanvases).forEach(id=>document.querySelector(`#${id}-panel`).hidden=id!==activeStudy);sizeCanvas(studyCanvases[activeStudy]);if(round)draw(round.visible,round.revealed?round.future:[])});
document.querySelectorAll('.allocation-btn').forEach(btn=>btn.onclick=()=>{allocation=Number(btn.dataset.allocation);document.querySelectorAll('.allocation-btn').forEach(x=>x.classList.toggle('active',x===btn));updateGameUI()});
fetch('/api/markets').then(r=>{if(!r.ok)throw Error(r.status);return r.json()}).then(data=>{markets=data;Object.values(markets).forEach(m=>m.candidates=buildCandidates(m.rows));ui.loading.remove();ui['start-game'].disabled=false;ui['start-game'].textContent='게임 시작 →';ui.nickname.focus()}).catch(()=>{ui['start-game'].textContent='데이터 로드 실패';ui['nickname-error'].textContent='서버를 다시 시작한 뒤 새로고침해 주세요.'});
