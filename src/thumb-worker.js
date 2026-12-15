import {library,indexFolders} from './thumb-library.js';
import {project,directory,source,captureLayer} from './thumb-project.js';

async function execute({data,cwd,op,a,file}){
  if(op==='folder')return indexFolders(data,file?[file]:[]);
  if(op==='library'){
    const {sheet,...items}=await library(data,a);
    return items;
  }
  if(op==='import')return {source:await source(directory(cwd),file)};
  if(op==='capture'){
    const {preview,...record}=await captureLayer(cwd,a);
    return record;
  }
  return project(data,cwd,a,true);
}
process.on('message',async message=>{
  try{process.send({value:await execute(message)})}
  catch(e){process.send({error:e.message})}
});
