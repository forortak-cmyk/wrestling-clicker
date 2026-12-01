const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm=require('node:vm');
const {test} = require('node:test');
const read = p => fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const html=read('index.html');
const migration=read('supabase/migrations/20261201190000_withdrawal_rate_2500.sql');
const cfg=Object.fromEntries(['WITHDRAW_RATE_COINS','WITHDRAW_RATE_AMD','MIN_WITHDRAW_COINS'].map(k=>[k,Number(html.match(new RegExp(k+': (\\d+)'))[1])]));
const preview=html.match(/const amd = (Math\.floor\([^\n]+\));/)[1];
const sqlRate=migration.match(/v_amd := floor\(\(p_coins::numeric \* (\d+)\) \/ (\d+)\);/);
test('new rate shown; minimum and click power unchanged',()=>{assert.deepEqual(cfg,{WITHDRAW_RATE_COINS:250000000,WITHDRAW_RATE_AMD:2500,MIN_WITHDRAW_COINS:250000000});assert.match(html,/250,000,000 💰 = 2,500 ֏/);assert.match(html,/MAX_POWER: 750/);assert.match(migration,/p_coins < 250000000/);});
test('estimates and exact server arithmetic agree',()=>{assert.ok(sqlRate);for(const c of [0,249999999,250000000,250099999,250100000,500000000,99999999999999,100000000000000]){const result=vm.runInNewContext('(function(){ return '+preview+' }).call(cfg)',{coins:c,cfg});assert.equal(result,Number(BigInt(c)*BigInt(sqlRate[1])/BigInt(sqlRate[2])))}})
