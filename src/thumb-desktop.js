import {fork,spawn} from 'node:child_process';
import {dialog,shell} from 'electron';
import path from 'node:path';
import {contained} from './runtime.js';
import {withoutProviderKeys} from './providers.js';

function work(entry,message){
  return new Promise((resolve,reject)=>{
    const child=fork(entry,[],{windowsHide:true,env:{...withoutProviderKeys(process.env),ELECTRON_RUN_AS_NODE:'1'},silent:true});
    child.stdout.resume();child.stderr.resume();
    child.once('error',reject);
    child.once('exit',()=>reject(Error('Designer worker exited')));
    child.once('message',r=>{child.disconnect();if(r.error)reject(Error(r.error));else resolve(r.value)});
    child.send(message);
  });
}
function photoshop(file){
  const code='$ErrorActionPreference="Stop"; $app=New-Object -ComObject Photoshop.Application; $app.Visible=$true; [void]$app.Open($env:GFX_PSD)';
  return new Promise((resolve,reject)=>{
    const child=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',code],{env:{...withoutProviderKeys(process.env),GFX_PSD:file},windowsHide:true,stdio:'ignore'});
    child.once('error',reject);
    child.once('exit',c=>resolve(!c));
  });
}
export async function designerAction(window,ws,{id,op,a={}}){
  const data=ws.data;
  const cwd=op==='folder'||op==='library'?null:contained(path.join(data,'workspaces'),ws.store.get(id).id);
  let file;
  if(op==='folder'||op==='import'){
    const picked=await dialog.showOpenDialog(window,op==='folder'?{properties:['openDirectory']}:{properties:['openFile'],filters:[{name:'Image',extensions:['png','jpg','jpeg','webp','psd']}]});
    if(picked.canceled)return null;
    file=picked.filePaths[0];
  }
  if(op==='refresh')op='folder';
  if(op==='photoshop')a={action:'export'};
  const result=await work(path.join(path.dirname(ws.assets),'thumb-worker.js'),{data,cwd,op,a,file});
  if(result.files?.length){
    if(op==='photoshop')result.opened=await photoshop(result.files[1]).catch(()=>false);
    if(!result.opened)shell.showItemInFolder(result.files[0]);
  }
  return result;
}
