import test from 'node:test';
import assert from 'node:assert/strict';
import fengari from 'fengari';
import { vfxReference } from '../src/vfx-system.js';
import { flameReference } from '../src/vfx-flame.js';

test('Blade fire requires uploaded masks and exports a bounded client lifecycle API',()=>{
 assert.throws(()=>flameReference());assert.throws(()=>flameReference({flame_texture:'bad";require(1)'}));
 const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;
 for(const quality of ['low','medium','high']){
  const r=flameReference({flame_texture:'rbxassetid://123',glint_texture:'rbxassetid://456',quality});
  assert.ok(r.budget.sites*r.budget.ratePerSite*r.budget.lifetimeMax<12);
  const state=lauxlib.luaL_newstate();lualib.luaL_openlibs(state);
  const code='game={GetService=function()return {}end};Color3={fromRGB=function()return {}end};local function build()\n'+r.code+'\nend;local api=build();assert(type(api.Attach)=="function" and api.ActiveCount()==0)';
  let result=lauxlib.luaL_loadstring(state,to_luastring(code));if(result===lua.LUA_OK)result=lua.lua_pcall(state,0,0,0);
  assert.equal(result,lua.LUA_OK,result?to_jsstring(lua.lua_tostring(state,-1)):'');lua.lua_close(state);
 }
});
test('All VFX variants compile as Lua and expose bounded, client-only presentation APIs',()=>{
 const {lua,lauxlib,lualib,to_luastring,to_jsstring}=fengari;
 for(const effect of ['parry','impact','slash','dash','charge'])for(const quality of ['low','medium','high']){
  const r=vfxReference({effect,quality});assert.ok(r.budget.concurrent<=8&&r.budget.particles<=20&&r.profile.release<1);
  const state=lauxlib.luaL_newstate();lualib.luaL_openlibs(state);const code='game={GetService=function()return {} end}\nColor3={fromRGB=function()return {} end}\nlocal function module()\n'+r.code+'\nend\nlocal api=module();assert(type(api.Play)=="function" and type(api.BindTrail)=="function" and api.ActiveCount()==0)';
  let status=lauxlib.luaL_loadstring(state,to_luastring(code));if(status===lua.LUA_OK)status=lua.lua_pcall(state,0,0,0);assert.equal(status,lua.LUA_OK,status?to_jsstring(lua.lua_tostring(state,-1)):'');lua.lua_close(state);
  assert.ok(r.code.includes('RunService:IsClient()'));assert.ok(!r.code.includes('GetService("Lighting")'));assert.ok(!r.code.includes('require('));
 }
});
test('VFX inputs cannot inject code, exceed scale budget or select prototype fields',()=>{
 for(const options of [{effect:'__proto__'},{quality:'constructor'},{color:'0);error()'},{scale:NaN},{scale:20},{scale:0}])assert.throws(()=>vfxReference(options));
 assert.equal(vfxReference({quality:'low'}).budget.light,false);
 assert.throws(()=>vfxReference({spark_texture:'123";require(9)'}));
 const own=vfxReference({spark_texture:'rbxassetid://123',trail_texture:'rbxassetid://456'});
 assert.ok(own.code.includes('sparks.Texture="rbxassetid://123"'));
 assert.ok(own.code.includes('trail.Texture="rbxassetid://456"'));
});
