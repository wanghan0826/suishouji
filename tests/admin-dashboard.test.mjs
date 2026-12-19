import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createGameUsage} from '../scripts/game-usage.mjs';
import {ensureAnalytics} from '../scripts/analytics.mjs';
import {readDashboard} from '../scripts/admin-dashboard.mjs';

test('owner summary respects China days, data coverage, disabled accounts and distinct counts',t=>{
 const db=new DatabaseSync(':memory:'); t.after(()=>db.close());
 const now=Date.parse('2026-12-05T00:01:00+08:00'),day=86400000;
 db.exec('CREATE TABLE site_users(id INTEGER PRIMARY KEY,disabled INTEGER,created_at INTEGER); CREATE TABLE game_feedback(status TEXT);');
 ensureAnalytics(db);
 const empty=readDashboard(db,now);
 assert.equal(empty.trend.length,30);
 assert.equal(empty.ranges[1].players,null);
 assert.equal(empty.trend.at(-1).visitors,0);
 const usage=createGameUsage(db,now-10*day);
 const add=db.prepare('INSERT INTO site_users VALUES(?,?,?)');
 add.run(1,0,now-30000);add.run(2,0,now-90000);add.run(3,1,now-30000);add.run(4,0,now-31*day);
 db.exec(`INSERT INTO game_feedback VALUES('new'),('planned'),('new');
   INSERT INTO analytics_daily(day,visitor,post_id,views) VALUES
   ('2026-12-05','private-browser',1,1),('2026-12-05','private-browser',2,2),('2026-12-05','no-read',0,0),('2026-12-04','other',1,5);`);
 usage.play('word','private-room',1,1,now);
 usage.play('draw','second-room',1,1,now);
 usage.play('draw','second-room',1,3,now);
 usage.play('word','older-room',1,2,now-90000);
 usage.play('mahjong','oldest',1,4,now-8*day);
 usage.finish('word','private-room',1,now);
 const data=readDashboard(db,now);
 assert.deepEqual(data.trend.at(-1),{day:'2026-12-05',views:3,visitors:1,registrations:1,players:1});
 assert.deepEqual(data.trend.at(-2),{day:'2026-12-04',views:5,visitors:1,registrations:1,players:1});
 assert.equal(data.accounts,3);assert.equal(data.pending,2);
 assert.equal(data.trend[0].players,null);assert.equal(data.trend.at(-3).players,0);
 assert.deepEqual([1,7,30].map(n=>data.ranges[n].players),[1,2,3]);
 assert.equal(data.ranges[7].games[0].name,'同频猜词');
 assert.equal(data.ranges[7].games[0].completed,1);
 assert.doesNotMatch(JSON.stringify(data),/private-room|private-browser|user_id/);
});
