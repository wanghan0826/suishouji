import {readGameUsage} from './game-usage.mjs';

const DAY=86400000;
const chinaDay=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);
const mapByDay=rows=>new Map(rows.map(row=>[row.day,row]));

// Only aggregate counts leave the server. Each range includes today's partial day.
export function readDashboard(db,now=Date.now()){
  const today=chinaDay(now);
  const first=chinaDay(now-29*DAY);
  const firstMs=Date.parse(first+'T00:00:00+08:00');
  const traffic=mapByDay(db.prepare(`SELECT day,SUM(views) views,
    COUNT(DISTINCT CASE WHEN views>0 THEN visitor END) visitors
    FROM analytics_daily WHERE day BETWEEN ? AND ? GROUP BY day`).all(first,today));
  const registrations=mapByDay(db.prepare(`SELECT date(created_at/1000,'unixepoch','+8 hours') day,COUNT(*) registrations
    FROM site_users WHERE disabled=0 AND created_at BETWEEN ? AND ? GROUP BY 1`).all(firstMs,now));
  const {accounts}=db.prepare('SELECT COUNT(*) accounts FROM site_users WHERE disabled=0').get();
  const {pending}=db.prepare("SELECT COUNT(*) pending FROM game_feedback WHERE status='new'").get();

  const ranges={};
  for(const days of [1,7,30]){
    const usage=readGameUsage(db,days,now);
    const since=chinaDay(now-(days-1)*DAY);
    const players=usage.startedAt==null ? null : db.prepare(`SELECT COUNT(DISTINCT p.user_id) n
      FROM game_usage_players p JOIN site_users u ON p.user_id=u.id
      WHERE u.disabled=0 AND p.day BETWEEN ? AND ?`).get(since,today).n;
    ranges[days]={...usage,players,since};
  }
  const started=ranges[30].startedAt;
  const players=started==null ? new Map() : mapByDay(db.prepare(`SELECT p.day,COUNT(DISTINCT p.user_id) players
    FROM game_usage_players p JOIN site_users u ON p.user_id=u.id
    WHERE u.disabled=0 AND p.day BETWEEN ? AND ? GROUP BY p.day`).all(first,today));
  const trend=Array.from({length:30},(_,i)=>{
    const day=chinaDay(now-(29-i)*DAY);
    const row=traffic.get(day);
    return {day,views:row?.views??0,visitors:row?.visitors??0,registrations:registrations.get(day)?.registrations??0,
      players:started==null||day<chinaDay(started)?null:players.get(day)?.players??0};
  });
  return {asOf:now,accounts,pending,trend,ranges};
}

