import test from 'node:test';
import assert from 'node:assert/strict';
import {animateScript} from '../src/blender-art.js';
import {animationReference, ANIMATION_ROLES, MOTION_STYLES} from '../src/animation-craft.js';
import {visualReviewInput} from '../src/studio-vision.js';
const base={source_file:'fixture.glb',end:11,tracks:[{type:'bone',target:'Foot',armature:'Rig',keys:[{frame:1,location:[0,0,0]},{frame:11,location:[0,0,0]}]}]};
test('Motion authoring rejects conflicting bone targets, malformed interpolation/contact data and excess baking',()=>{
 const invalid=[{loop:'yes'},{name:''},{review_frames:[4,3]}, {review_frames:[0,12]},
  {tracks:[{...base.tracks[0],interpolation:'RANDOM'}]},
  {tracks:[{...base.tracks[0],keys:[{frame:1,rotation:null}]}]},
  {tracks:[{...base.tracks[0],keys:[{frame:1,rotation:[0,0,0],interpolation:'BOUNCE'}]}]},
  {tracks:[base.tracks[0],{...base.tracks[0],armature:undefined}]},
  {contacts:[{type:'bone',target:'Foot',start:1,end:12,tolerance:.01}]},
  {contacts:[{type:'bone',target:'Foot',start:1,end:11,tolerance:0}]},
  {contacts:[{type:'bone',target:'Foot',start:1,end:11,tolerance:.01,point:[0,NaN,0]}]},
  {end:3600,tracks:Array.from({length:12},(_,i)=>({...base.tracks[0],target:'B'+i}))}];
 for(const input of invalid)assert.throws(()=>animateScript({...base,...input}));
 assert.doesNotThrow(()=>animateScript({...base,tracks:[base.tracks[0],{...base.tracks[0],armature:'OtherRig'}],contacts:[{type:'bone',target:'Foot',armature:'Rig',start:1,end:11,tolerance:.01,point:[0,1,0]}]}));
});
test('Motion roles and style are independent; catalog/errors never pretend a rig was inspected',()=>{
 assert.equal(animationReference().status,'reference_only');
 for(const role of ANIMATION_ROLES)for(const style of MOTION_STYLES){const ref=animationReference({role,style});assert.equal(ref.role,role);assert.equal(ref.style,style);assert.ok(ref.contacts&&ref.failure&&ref.beats);}
 assert.throws(()=>animationReference({role:'trade'}));assert.throws(()=>animationReference({style:'auto-guess'}));
 assert.notEqual(animationReference({role:'locomotion'}).beats,animationReference({role:'mechanical'}).beats);
 assert.equal(animationReference({role:'attack',style:'limited'}).contacts,animationReference({role:'attack',style:'grounded'}).contacts);
});
test('Animation review uses temporal/contact evidence; UI animation retains UI-specific review',()=>{
 const input=task=>visualReviewInput({after:{path:'actual.png'},pass:1,task})[0].text;
 for(const task of ['Improve the character animation','Исправь анимацию бега','Сделай позу персонажа']){
  assert.ok(input(task).includes('ANIMATION REVIEW'));assert.ok(input(task).includes('pose AND velocity'));
  assert.ok(!input(task).includes('Check playable floor/stairs/doors'));
 }
 assert.ok(input('Animate the settings menu').includes('UI ART REVIEW'));
});
