import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { DATA, findBlender, contained, exists } from './runtime.js';
import { capture } from './process.js';
import { renderSvgIcon } from './svg-icons.js';
import { toolboxMeshImportCode } from './toolbox-geometry.js';
import { renderIconScript, animateScript, sourceAsset, ANIMATION_INTERPOLATION } from './blender-art.js';
import { animationReference, ANIMATION_ROLES, MOTION_STYLES } from './animation-craft.js';
import { animationSheet } from './animation-sheet.js';
import { environmentPlan, environmentDrawing, ZONE_PHASES } from './environment-plan.js';
import { placementAuditCode } from './placement-audit.js';
import { motionAuditCode } from './motion-audit.js';
import { r6MotionCode } from './r6-motion.js';
import { meshPersistenceAuditCode } from './mesh-persistence-audit.js';
import { resolveRenderStyle, renderStyleSchema } from './render-style.js';
import { designReference } from './design-system.js';
import { designGuideImage } from './ui-design-guide.js';
import { guiAuditCode } from './gui-audit.js';
import { lightingAuditCode } from './lighting-audit.js';
import { developmentReference, DEVELOPMENT_TOPICS, DEVELOPMENT_LESSONS } from './development-reference.js';
import { buildingReference } from './building-reference.js';
import { textLiteral } from './text-literal.js';
import { vfxReference } from './vfx-system.js';
import { generateTexture, TEXTURE_KINDS, TEXTURE_SIZES } from './textures.js';
import { uploadTextures } from './texture-upload.js';
import { flameReference } from './vfx-flame.js';
import { stageTextures } from './texture-preview.js';
import { installPlayer, captureVfx } from './vfx-workflow.js';
import { shortCharacter } from './short-character.js';
import { shortPreview, shortReleaseCheck, shortRender, shortRetime, shortVoice } from './short-video.js';

const renderEffectsPython = await fs.readFile(new URL('./render-effects.py', import.meta.url), 'utf8');
const shortWorkspace = process.env.STUDIO_CODEX_WORKSPACE;
const tools = [
  {
    name:'short_release_check',
    description:'Decode an existing short_render job and check final portrait format, audio, SRT and sample timestamps for black, still and silent spans. Returns sampled images of the actual MP4. Review temporal animation and intelligibility separately, then recheck the newest export after changes.',
    inputSchema:{type:'object',properties:{job_id:{type:'string'},expect_narration:{type:'boolean'}},required:['job_id'],additionalProperties:false},
    annotations:{readOnlyHint:true}
  },
  {
    name:'short_retime',
    description:'Re-time existing narration locally with matching word captions and no cloud call. Use speed_mode:absolute with the matching voice_record for a requested final speed such as 1.36x, even if that source was retimed before. Relative mode uses a multiplier on the supplied record or audio_file with its own timings. change_pitch=true links pitch to the speed change. Verify the returned speed and use the result manifest for short_render. Import the new WAV at 1×.',
    inputSchema:{type:'object',properties:{
      voice_record:{type:'string'},audio_file:{type:'string'},speed:{type:'number',minimum:.5,maximum:2},speed_mode:{type:'string',enum:['relative','absolute']},change_pitch:{type:'boolean'},
      caption_case:{enum:['source','clip_first_upper']},
      words:{type:'array',minItems:1,maxItems:800,items:{type:'object',properties:{text:{type:'string'},start:{type:'number'},end:{type:'number'}},required:['text','start','end'],additionalProperties:false}}
    },additionalProperties:false}
  },
  {
    name: 'r6_motion_code',
    description: 'Get original editable Studio code for an assembled R6 cinematic actor: straight level walk with alternating ground support, ease in and settle, and a shoulder-pivot reach/prop grip. Use for ordinary R6 walk and reach before improvising the shot. Returns install_code (run in Studio Edit) and usage for a scene-local timeline. Bind the real rest-pose R6 with only the root anchored; stop other animation writers. Use actual floor points, check the returned duration, and tune the shot. No scene edit or QA performed by this call.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'motion_audit_code',
    description: 'Build a bounded read-only Luau script for the playing Roblox Studio Client. Execute it in the intended Studio Client during the take. Checks standard R6 joint links and independently anchored body parts, then samples rig/rig, rig/set, camera/solid, travel and planted contacts. Give exact actor and set paths and choose the walk speed range before measuring. Times start after delay; synchronize with the planned shot. Coverage is incomplete if sampling skips a substantial interval. Check candidates and actual motion before recording. No scene edit or Play toggle.',
    inputSchema: {
      type: 'object',
      properties: {
        actors: { type: 'array', minItems: 1, maxItems: 8, items: {
          type: 'object', properties: { path: { type: 'string', maxLength: 300 }, contacts: {
            type:'array', maxItems:12, description:'Explicit world-fixed plant windows. Use direct R6 limb or foot/hand part names. Omit swing/pivot phases and moving platforms.',
            items:{type:'object',properties:{part:{type:'string'},from:{type:'number'},to:{type:'number'},tolerance:{type:'number'},
              offset:{type:'array',minItems:3,maxItems:3,items:{type:'number'},description:'Local sole or palm point in XYZ studs. Defaults to part center.'}
            },required:['part','from','to'],additionalProperties:false}
          }, walk: {
            type: 'object', properties: {
              from: { type: 'number' }, to: { type: 'number' }, min_speed: { type: 'number' }, max_speed: { type: 'number' }
            }, required: ['from','to','min_speed'], additionalProperties: false
          } }, required: ['path'], additionalProperties: false
        } },
        scene_roots: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 300 } },
        ignore: { type: 'array', maxItems: 16, items: { type: 'string', maxLength: 300 } },
        duration: { type: 'number', minimum: .5, maximum: 8 },
        delay: { type: 'number', minimum: 0, maximum: 5 },
        sample_hz: { type: 'integer', minimum: 10, maximum: 30 },
        camera: { type: 'boolean' }
      },
      required: ['actors'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: true }
  },
  {
    name:'short_character', description:'Read or save the reusable original cast for this chat. Save by stable lowercase id. Include defining visual traits, default wardrobe, acting and voice. A saved rig points to an actual model or reusable Studio rig that was made or provided; a profile itself is not a mesh. Existing ids are updated by field.',
    inputSchema:{type:'object',properties:{action:{enum:['read','save']},id:{type:'string'},name:{type:'string'},appearance:{type:'string'},wardrobe:{type:'string'},acting:{type:'string'},voice:{type:'string'},rig:{type:'string'}},additionalProperties:false}
  },
  {
    name:'short_voice', description:'Create local narration. Prefer Rewind Kokoro (English Adam, am_adam) when its key is configured. Send only the finished script; synthesis consumes provider tokens. Use ElevenLabs only if selected or if Rewind was never configured. Rewind measures word timings locally using Whisper and caches the take across speed and pitch changes. Reuse the returned voice.json for rendering and check any timing_warning. A voiced_unaligned result has usable WAV but no word timings. Do not invent timing or generate another take just to fix captions. Keys are configured locally.',
    inputSchema:{type:'object',properties:{text:{type:'string',minLength:1,maxLength:3500},speed:{type:'number',minimum:.8,maximum:1.5},pitch:{type:'number',minimum:-4,maximum:4},provider:{type:'string',enum:['rewind','elevenlabs']},voice_id:{type:'string'}},required:['text'],additionalProperties:false}
  },
  {
    name:'short_render', description:'Automatically cut actual local clips or still images on chosen narration words, crop vertically, place subtitles and export H.264 MP4 and SRT/ASS. The first start_word is 0; later cuts use increasing zero-based indexes into words. file is workspace local or an authorized Blender output under GPT Studio assets. from is the clip source in point in seconds; supply enough footage. caption_y defaults to .58 of frame height. Default group_size=1: one spoken word on screen at a time, advancing at actual speech timings. Use 2–4 only if explicitly requested. Audio and timings must correspond; omit audio_file for visual previz. Default 540x960 draft or 1080x1920 final. No publication.',
    inputSchema:{type:'object',properties:{label:{type:'string'},audio_file:{type:'string'},voice_record:{type:'string',description:'Use the matching WAV and word timings together; omit audio_file and words when supplied.'},quality:{enum:['draft','final']},group_size:{type:'integer',minimum:1,maximum:4},
      words:{type:'array',minItems:1,maxItems:800,items:{type:'object',properties:{text:{type:'string'},start:{type:'number'},end:{type:'number'}},required:['text','start','end'],additionalProperties:false}},
      shots:{type:'array',minItems:1,maxItems:64,items:{type:'object',properties:{file:{type:'string'},start_word:{type:'integer'},from:{type:'number'},focus_x:{type:'number'},focus_y:{type:'number'},caption_x:{type:'number'},caption_y:{type:'number'}},required:['file','start_word'],additionalProperties:false}}
    },required:['shots'],additionalProperties:false}
  },
  {
    name:'short_preview', description:'Return actual rendered picture samples from a short_render job in this chat. Use at the hook, cuts or payoff to inspect the final captions and subject framing. Samples do not verify audio or playback.',
    inputSchema:{type:'object',properties:{job_id:{type:'string'},times:{type:'array',minItems:1,maxItems:4,items:{type:'number'}}},required:['job_id'],additionalProperties:false},annotations:{readOnlyHint:true}
  },
  {name:'building_reference',description:'Original concise construction case library: three separate general-realism tutorials (exterior lighting, landscape dressing, medieval tower) and two copyrighted SCP map studies in nine files. No arguments lists cases; query selects relevant cases; case_id reads one study and its exact evidence limits. Optional image names a listed privately installed reference view. Never copies map assets/IDs/layouts, changes Studio or claims model training. Missing images are explicitly unverified. Do not impose SCP or realism on other styles.',inputSchema:{type:'object',properties:{query:{type:'string',maxLength:2000},case_id:{type:'string'},image:{type:'string',maxLength:80}},additionalProperties:false},annotations:{readOnlyHint:true}},
  {name:'mesh_persistence_audit_code',description:'Read-only Luau inventory for the actual selected Edit, Client or Server DataModel. Finds empty MeshPart/FileMesh sources, temporary Content.fromObject geometry, and failed current asset fetches. Execute returned code using actual Studio tools in EACH relevant DataModel; it does not start a playtest or publish/upload anything. Edit appearance is not proof of client loading. Output has bounded issues and explicit truncated/unknown states. Use for Blender/custom-mesh insertion and checkerboard/box replacements in Play.',inputSchema:{type:'object',properties:{root:{type:'string',maxLength:300},max_meshes:{type:'integer',minimum:1,maximum:4096}},additionalProperties:false},annotations:{readOnlyHint:true}},
  {name:'environment_plan',description:'Task-local master plan/progress for a large map or enormous building. Define connected bounded zones, elevations, purposes, landmarks and asset families before bulk placement. Read after compaction/resume. Update passes without skipping layout/kit/build/review; revise resets changed zones and invalidates neighboring reviewed junctions. Writes only chat plan records, never Studio geometry. Declared progress and connectivity/bounds warnings are NOT visual/runtime certification. Use placement_audit_code and actual views.',inputSchema:{type:'object',properties:{action:{type:'string',enum:['read','create','revise','update_zone']},brief:{type:'string',maxLength:2000},style:{type:'string',maxLength:300},entry:{type:'string'},zones:{type:'array',minItems:2,maxItems:40,items:{type:'object',properties:{id:{type:'string',pattern:'^[A-Za-z][A-Za-z0-9_-]{0,39}$'},name:{type:'string',maxLength:120},purpose:{type:'string',maxLength:500},landmark:{type:'string',maxLength:500},center:{type:'array',minItems:3,maxItems:3,items:{type:'number'}},size:{type:'array',minItems:3,maxItems:3,items:{type:'number',exclusiveMinimum:0}},assets:{type:'array',maxItems:16,items:{type:'string',maxLength:160}}},required:['id','name','purpose','landmark','center','size','assets'],additionalProperties:false}},connections:{type:'array',maxItems:100,items:{type:'object',properties:{from:{type:'string'},to:{type:'string'},kind:{type:'string',enum:['walk','stairs','bridge','teleport']},width:{type:'number',minimum:1,maximum:128}},required:['from','to','kind','width'],additionalProperties:false}},zone_id:{type:'string'},phase:{type:'string',enum:ZONE_PHASES},review:{type:'object',properties:Object.fromEntries(['gameplay_view','junctions','supports','joins','asset_route'].map(k=>[k,{type:'string',maxLength:1200}])),required:['gameplay_view','junctions','supports','joins','asset_route'],additionalProperties:false}},additionalProperties:false}},
  {name:'placement_audit_code',description:'Read-only Luau route/support diagnostics for actual large-map geometry. Returns code only; execute through actual Studio execute_luau in Edit mode. Explicit world route points are intended FEET heights. Samples center/edges for collidable ground, height discontinuities and body-clearance bounding-box candidates; optional exact model/part support paths sample their bounding bases. Does not move/delete anything, solve paths or prove full-map correctness. Inspect candidates in player views and authorized navigation. Use per-zone/junction batches; truncated means coverage incomplete.',inputSchema:{type:'object',properties:{root:{type:'string',maxLength:300},max_samples:{type:'integer',minimum:8,maximum:512},support_paths:{type:'array',maxItems:32,items:{type:'string',maxLength:300}},routes:{type:'array',maxItems:12,items:{type:'object',properties:{name:{type:'string',maxLength:120},points:{type:'array',minItems:2,maxItems:32,items:{type:'array',minItems:3,maxItems:3,items:{type:'number'}}},width:{type:'number',minimum:2,maximum:32},height:{type:'number',minimum:3,maximum:20},step:{type:'number',minimum:.1,maximum:4},max_drop:{type:'number',minimum:.1,maximum:16},spacing:{type:'number',minimum:1,maximum:8}},required:['name','points'],additionalProperties:false}}},additionalProperties:false},annotations:{readOnlyHint:true}},
  {name:'animation_reference',description:'Original animation/posing craft by motion role and style: beat structure, weight/support, contacts, arcs, spacing and defect correction. Catalog without role. Not an animation generator, rig inspection or quality certification; apply to actual rig and inspect playback. Role/style/rig are independent.',inputSchema:{type:'object',properties:{role:{type:'string',enum:ANIMATION_ROLES},style:{type:'string',enum:MOTION_STYLES}},additionalProperties:false},annotations:{readOnlyHint:true}},
  {name:'texture_preview',description:'Stage 1-8 generated source PNGs in the installed Windows Studio content folder. Returns local rbxasset://textures/gpt-studio/<content-hash>.png IDs for free in-Studio iteration BEFORE upload. A redraw gets a new ID to avoid stale image caching. Select a connected studio_id. Local computer only; other players cannot see these. Does not assign properties or publish anything. Inspect them on the actual effect with vfx_capture; upload only settled maps and replace every preview URI before delivery.',inputSchema:{type:'object',properties:{job_id:{type:'string'},studio_id:{type:'string'},files:{type:'array',minItems:1,maxItems:8,items:{type:'string'}}},required:['job_id','studio_id','files'],additionalProperties:false}},
  {name:'vfx_player_install',description:'Install our original editable template player as ReplicatedStorage.VFX.GPTVFX. Keeps manually edited or foreign modules. Client Play(template,CFrame,options) clones and cleans its effect; one clock controls particle TimeScale, beam scroll, trail lifetime, lights and Start/End mesh motion. Handle supports setTimeScale, seekAndHold, freeze, stop, onStep. Reads EmitDelay/EmitCount/EmitDuration/EffectDuration; bounds 30 seconds, 512 instances, 2000 burst particles and eight concurrent effects. No gameplay/Lighting edits. Use vfx_capture for actual visual inspection.',inputSchema:{type:'object',properties:{studio_id:{type:'string'}},required:['studio_id'],additionalProperties:false}},
  {name:'vfx_capture',description:'Capture 2-8 ascending moments of a Model/BasePart VFX template using the official Studio MCP in EDIT mode. Returns a labeled contact sheet plus per-frame actual time/ended state, warnings and cleanup result. Plays a temporary sanitized clone with our original player; does not alter the template, start playtest or install a persistent module. Native Trails cannot be held exactly; final full-speed client inspection is still needed. Specify camera_position/look_at_position for close or real player distance. Include a moment beyond the tail to inspect disappearance. The original camera is restored and temporary instances removed even on error; watchdog handles disconnects. No custom play code.',inputSchema:{type:'object',properties:{studio_id:{type:'string'},effect:{type:'string',maxLength:300},moments:{type:'array',minItems:2,maxItems:8,items:{type:'number',minimum:0,maximum:30}},at:{type:'array',items:{type:'number'},minItems:3,maxItems:3},camera_position:{type:'array',items:{type:'number'},minItems:3,maxItems:3},look_at_position:{type:'array',items:{type:'number'},minItems:3,maxItems:3}},required:['studio_id','effect'],additionalProperties:false}},
  {name:'vfx_flame_reference',description:'Original client flame-aura module for an actual sword/blade: rising irregular textured fire tongues, sparse glints, per-weapon budgets and Stop/unequip cleanup. No orbit rings, global Lighting edits or gameplay mutations. Requires actual uploaded flame_texture; generate an original flame mask, inspect and upload first. Returns code only; attach to real local blade endpoints and verify movement in Studio.',inputSchema:{type:'object',properties:{flame_texture:{type:'string',pattern:'^rbxassetid://[1-9][0-9]{0,15}$'},glint_texture:{type:'string',pattern:'^rbxassetid://[1-9][0-9]{0,15}$'},color:{type:'string'},scale:{type:'number',minimum:.25,maximum:4},quality:{type:'string',enum:['low','medium','high']}},required:['flame_texture'],additionalProperties:false},annotations:{readOnlyHint:true}},
  { name:'texture_generate', description:'Create original procedural PNG textures with Blender bundled Python/NumPy: transparent VFX masks or a color/roughness/metalness/normal material set. Deterministic seed, editable source and per-map alpha diagnostics. Presets are starting shapes; design custom silhouettes with texture_build. Local creation only. Inspect asset_preview then texture_upload for actual Roblox IDs.', inputSchema:{type:'object',properties:{kind:{type:'string',enum:TEXTURE_KINDS},name:{type:'string',pattern:'^[A-Za-z][A-Za-z0-9_-]{0,63}$'},size:{type:'integer',enum:TEXTURE_SIZES},seed:{type:'integer',minimum:0,maximum:2147483647},color:{type:'string',pattern:'^#[0-9a-fA-F]{6}$'},detail:{type:'number',minimum:0,maximum:1},glow:{type:'number',minimum:0,maximum:.5}},additionalProperties:false} },
  { name:'texture_build', description:'Run original custom texture Python in local Blender. Available: np (NumPy), TEX_SIZE, OUTPUT_DIR, gpt_texture.tex_coords(size), tex_edge(signed_field,soft), tex_curve(XY_points,samples), tex_stroke(x,y,curve,width_function), blur(field,sigma), halo(field,strength,radius), draw_texture(name,field_or_function,size,role), material(name,kind,color,size,detail). Draw up to 12 maps; save via draw_texture. Scalar mask becomes white RGBA with alpha; RGB/RGBA arrays supported. Rejects NaN/Infinity. PNGs have no Blender display transform. Trusted workspace execution, 3 minute limit. No upload or scene edits.',inputSchema:{type:'object',properties:{python:{type:'string',maxLength:80000},name:{type:'string',pattern:'^[A-Za-z][A-Za-z0-9_-]{0,63}$'},size:{type:'integer',enum:TEXTURE_SIZES},seed:{type:'integer',minimum:0,maximum:2147483647}},required:['python'],additionalProperties:false} },
  { name:'texture_upload', description:'Upload 1-8 explicitly named generated PNGs from a local asset job to Roblox through the official Studio upload_image tool. Supports textures, SVG icons and Blender renders. Select studio_id via list_roblox_studios. Call only when uploading is requested or necessary for the requested in-game image/VFX/material. Returns real per-file rbxassetid values and records partial successes to avoid duplicate uploads. A short-lived internal loopback transfer starts and stops automatically; no external host, API key or cookie needed. Does not assign properties, publish a place or list items for sale. Inspect moderation/permissions and actual in-game loading.',inputSchema:{type:'object',properties:{job_id:{type:'string'},studio_id:{type:'string'},files:{type:'array',minItems:1,maxItems:8,items:{type:'string'}}},required:['job_id','studio_id','files'],additionalProperties:false} },
  { name: 'development_reference', description: 'Offline Roblox development handbook: original practical lessons on architecture, real meshes/foliage/PBR, VFX/particles/beams/trails, lighting, GUI, Unicode, gameplay authority/persistence, animation and performance. No arguments returns a catalog; read by topic, exact lesson ID or short Russian/English query. Includes methods, verification, common failures and primary-source links. Does not train a model, execute code or certify quality. Verify current API details where needed.', inputSchema: { type: 'object', properties: { topic: { type: 'string' }, lesson: { type: 'string' }, query: { type: 'string', maxLength: 2000 } }, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'text_literal', description: 'Convert exact intended text to an ASCII-only Luau utf8.char expression so Cyrillic, emoji and quotes survive uncertain Windows shell encodings. Does not change Studio. Assign with real Studio tools, then read back and compare the actual Text. Does not guess or automatically repair existing corrupted text.', inputSchema: { type: 'object', properties: { text: { type: 'string', maxLength: 8192 } }, required: ['text'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'lighting_audit_code', description: 'Generate a read-only Luau lighting inventory for execution through actual Studio tools. Reports Lighting settings, direct Lighting/CurrentCamera effects and emitters near the current camera; excludes stored presets. Flags are review candidates, not lux/coverage/performance measurements or artistic scores. Does not change lights or certify image quality; inspect actual screenshots.', inputSchema: { type: 'object', properties: { radius: { type: 'number', minimum: 16, maximum: 512 }, max_sources: { type: 'integer', minimum: 1, maximum: 200 } }, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'vfx_reference', description: 'Original bounded client VFX module: glowing parry/impact/slash/dash/charge bursts, layered trails, sparse particles and cleanup. Returns Luau source and usage; does not create, trigger or test effects in Studio. No Blade Ball assets, remote modules, gameplay mutation or global Lighting changes. Adapt to actual game events and verify in motion.', inputSchema: { type: 'object', properties: { effect: { type: 'string', enum: ['parry','impact','slash','dash','charge'] }, color: { type: 'string' }, scale: { type: 'number', minimum: 0.25, maximum: 4 }, quality: { type: 'string', enum: ['low','medium','high'] } }, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'design_reference', description: 'Multi-style Roblox UI art direction and original native components. Without style returns 13 directions; with style returns distinct shapes, type/material/icon/density/motion craft, stateful Panel/Action/ItemCell/Motion source and separate recipes for trade/avatar/inventory/settings/main/HUD/shop. This is not a palette swap of one template. Choose composition, art direction and spatial needs independently. spatial:true adds camera/viewport/slot-transfer guidance. An optional actual user-supplied cyber reference can be returned locally; no generated replacement mockup. No Studio changes.', inputSchema: { type: 'object', properties: { style: { type: 'string' }, spatial: { type: 'boolean', description:'Read extra camera/viewport/slot-motion guidance; 3D does not select an art direction or require tilted panels.' } }, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'gui_audit_code', description: 'Generate a read-only Luau audit for actual Studio GUI. Run returned code through the available Studio execution tool. Reports text clipping, overlapping text rectangles, offscreen labels, small text and filler hints. PlayerGui runtime measurements preferred; edit-mode/StarterGui can be unmeasured. Candidates require visual review; never auto-deletes or certifies beauty/gameplay.', inputSchema: { type: 'object', properties: { root: { type: 'string', enum: ['PlayerGui','StarterGui'] }, screen_name: { type: 'string' }, player_name: { type: 'string' } }, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'svg_icon', description: 'Create an original vector icon from SVG geometry and rasterize it to transparent PNGs. Rejects scripts, external references and embedded images. SVG source remains editable. No image generation service.', inputSchema: { type: 'object', properties: { svg: { type: 'string' }, name: { type: 'string' }, sizes: { type: 'array', items: { type: 'integer', enum: [64,128,256,512,1024] }, maxItems: 4 } }, required: ['svg'], additionalProperties: false } },
  { name: 'toolbox_mesh_import_code', description: 'Generate a fixed Luau recipe for geometry-only Toolbox import. Does NOT import by itself. Execute through actual Studio edit tools. Raw asset stays unparented; fresh MeshParts and legacy Part+SpecialMesh FileMesh visuals are reconstructed without scripts/package links and staged in ServerStorage. Preserves legacy texture/scale/offset. Primitive-only components are omitted; inspect completeness. Not a license or malware certification.', inputSchema: { type: 'object', properties: { asset_id: { type: 'string' }, max_meshes: { type: 'integer', minimum: 1, maximum: 500 } }, required: ['asset_id'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'blender_render_icon', description: 'Render an original beveled 3D menu icon or an original block-character portrait using Blender, studio lighting and a transparent background. Optional authorized local GLB/FBX source_file inside GPT Studio data (attached file or previous export). Without a character source, creates a generic original character, not the real player avatar. Saves PNG, blend, GLB, FBX. Custom shapes/poses use blender_build.', inputSchema: { type: 'object', properties: { kind: { type: 'string', enum: ['icon','character'] }, symbol: { type: 'string', enum: ['shield','play','crate'] }, name: { type: 'string' }, color: { type: 'string' }, size: { type: 'integer', enum: [512,1024] }, source_file: { type: 'string' } }, additionalProperties: false } },
  { name: 'blender_animate', description: 'Animate an authorized local GLB/FBX asset in Blender using ordered keyframes for named objects or bones. Rotation is local XYZ Euler radians relative to the imported pose; location is a local delta; scale is a multiplier. Exports animated GLB for the built-in 3D player and baked FBX for Studio Animation Editor. Does not publish an AnimationId. Use blender_build first for custom modeling/rigging or to inspect exact bone names. Roblox skeletal playback requires a compatible rig.', inputSchema: { type: 'object', properties: { source_file: { type: 'string' }, name: { type: 'string' }, fps: { type: 'integer', minimum: 1, maximum: 120 }, start: { type: 'integer', minimum: 0 }, end: { type: 'integer' }, loop: { type: 'boolean' }, tracks: { type: 'array', minItems: 1, maxItems: 100, items: { type: 'object', properties: { type: { type: 'string', enum: ['object','bone'] }, target: { type: 'string' }, keys: { type: 'array', items: { type: 'object', properties: { frame: { type: 'integer' }, rotation: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, location: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 }, scale: { type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3 } }, required: ['frame'], additionalProperties: false } } }, required: ['type','target','keys'], additionalProperties: false } } }, required: ['source_file','tracks'], additionalProperties: false } },
  { name: 'asset_preview', description: 'Return a generated texture map, Blender render or rasterized SVG PNG for visual inspection. file selects a specific PNG; default preview.png.', inputSchema: { type: 'object', properties: { job_id: { type: 'string' }, file:{type:'string'} }, required: ['job_id'], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'blender_info', description: 'Find the local Blender installation and output folder. Does not install anything.', inputSchema: { type: 'object', properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: 'blender_build', description: 'Run a bpy Python modeling script in local Blender (trusted user workspace only). OUTPUT_DIR is provided. The wrapper saves scene.blend, exports model.glb and model.fbx, and renders preview.png. Does not upload or import into Roblox. Script controls model, materials, camera, lighting and render settings. Execution limit 5 minutes.', inputSchema: { type: 'object', properties: { python: { type: 'string', description: 'bpy Python source. Use OUTPUT_DIR for any output files.' }, name: { type: 'string', description: 'Short asset label' } }, required: ['python'], additionalProperties: false }, annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false } },
  { name: 'blender_preview', description: 'Return the Blender preview PNG as an image for visual inspection.', inputSchema: { type: 'object', properties: { job_id: { type: 'string' } }, required: ['job_id'], additionalProperties: false }, annotations: { readOnlyHint: true } }
];
const iconTool = tools.find(tool => tool.name === 'blender_render_icon');
const mapTool=tools.find(tool=>tool.name==='environment_plan');
mapTool.inputSchema.properties.action.enum.push('draw');
const mapProps=mapTool.inputSchema.properties;
mapProps.zones.minItems=1;
mapProps.zones.items.required=['id'];
mapProps.zones_mode={type:'string',enum:['merge','replace'],description:'revise defaults to merging supplied zones by id; existing zone fields may be omitted. New zones/create need all fields. replace explicitly replaces the full list to remove zones; also update entry/connections/structures to remain valid. connections and structures always replace their full arrays when supplied.'};
mapTool.description+=' revise merges zones by id by default and preserves omitted zones. Use zones_mode:replace only for an intentional full-list replacement; connections/structures are full-array replacements.';
mapProps.connections.items.properties.kind.enum.push('ramp','underpass');
mapProps.connections.items.properties.waypoints={type:'array',minItems:2,maxItems:32,items:{type:'array',minItems:3,maxItems:3,items:{type:'number'}},description:'Actual feet-height world coordinates, used for the drawing and corridor-envelope checks. Without these the connection is explicitly schematic.'};
mapProps.connections.items.properties.headroom={type:'number',minimum:3,maximum:20};
mapProps.structures={type:'array',maxItems:96,description:'Main occupied envelopes: walls, decks, buildings, stairs and critical obstacles, not every decorative part. Openings need separate volumes or obstacle:false plus an actual scene audit.',items:{type:'object',properties:{id:{type:'string',pattern:'^[A-Za-z][A-Za-z0-9_-]{0,39}$'},zone_id:{type:'string'},name:{type:'string',maxLength:160},kind:{type:'string',enum:['building','wall','bridge','stairs','platform','landmark','vegetation']},center:{type:'array',minItems:3,maxItems:3,items:{type:'number'}},size:{type:'array',minItems:3,maxItems:3,items:{type:'number',exclusiveMinimum:0}},yaw:{type:'number',minimum:-360,maximum:360},obstacle:{type:'boolean'}},required:['id','zone_id','name','kind','center','size'],additionalProperties:false}};
mapProps.route_index={type:'integer',minimum:0,maximum:99,description:'For draw, choose the connection to show in the height profile.'};
mapTool.description+=' action:draw creates an actual coordinate-based PNG/SVG working drawing, top view with dimensions, occupied envelopes, reserved corridors and one route-height profile; returns an image and a persistent preview asset visible in chat/Assets. Optional zone_id focuses a zone. Inspect/redraw this plan before building; do not pass labeled plans to svg_icon. A 2D drawing is not proof of 3D clearance or runtime persistence.';
const placementTool=tools.find(t=>t.name==='placement_audit_code');
placementTool.inputSchema.properties.overlap_pairs={type:'array',maxItems:64,items:{type:'object',properties:{a:{type:'string',maxLength:300},b:{type:'string',maxLength:300}},required:['a','b'],additionalProperties:false}};
placementTool.inputSchema.properties.routes.items.properties.spacing.minimum=.25;
placementTool.description+=' Fine stair/junction sampling supports spacing .25–8 studs within the same global max_samples budget. Parameter errors name the exact invalid route/field.';
placementTool.description+=' overlap_pairs selects up to 64 exact neighboring Model/BasePart pairs inside root. Reports oriented bounding-envelope intersections independently of CanQuery, including noncollidable decoration; openings/intentional nested construction need actual visual interpretation. Touching faces are not reported as penetration.';
const animationTool=tools.find(tool=>tool.name==='blender_animate');
animationTool.description='Author motion on an authorized local GLB/FBX in a NEW Blender scene. Replaces imported animation only in the output; original file is retained. Imported-pose local XYZ radians/deltas/scale multipliers, exact object/bone names, optional armature qualifier. Explicit outgoing interpolation, quaternion shortest arcs baked at every integer frame (40000 target-frame budget). Add breakdowns for turns over 180 degrees; no IK or automatic contact solving. Returns animation_review with loop pose/velocity and specified world-contact drift, plus actual two-view poses.png. Inspect sheet then full-speed playback; these are not artistic/Roblox compatibility scores. GLB/FBX export, no publication. loop defaults false.';
const animationProps=animationTool.inputSchema.properties;
animationProps.name.maxLength=100;
animationProps.review_frames={type:'array',minItems:2,maxItems:6,items:{type:'integer',minimum:0},description:'Ascending key poses to render from two views; default six evenly spaced frames.'};
const targetProps={type:{type:'string',enum:['object','bone']},target:{type:'string',minLength:1,maxLength:120},armature:{type:'string',minLength:1,maxLength:120,description:'Exact armature object name for bone targets only.'}};
const interpolation={type:'string',enum:ANIMATION_INTERPOLATION,description:'Outgoing segment interpolation; default LINEAR. SMOOTH stops at both ends; avoid on each fast breakdown.'};
Object.assign(animationProps.tracks.items.properties,targetProps,{interpolation});
animationProps.tracks.items.properties.keys.maxItems=500;
animationProps.tracks.items.properties.keys.items.properties.interpolation=interpolation;
animationProps.contacts={type:'array',maxItems:16,items:{type:'object',properties:{...targetProps,start:{type:'integer',minimum:0},end:{type:'integer',minimum:0},point:{type:'array',minItems:3,maxItems:3,items:{type:'number'},description:'Target-local contact point; default bone head/object origin.'},tolerance:{type:'number',exclusiveMinimum:0,maximum:10000,description:'Allowed world-fixed drift in source units; choose for actual rig scale.'}},required:['type','target','start','end','tolerance'],additionalProperties:false}};
const handbookTool=tools.find(tool=>tool.name==='development_reference');
handbookTool.inputSchema.properties.topic.enum=DEVELOPMENT_TOPICS;
handbookTool.inputSchema.properties.lesson.enum=DEVELOPMENT_LESSONS;
handbookTool.description+=' Select topic/lesson from the schema enums. GUI layout is gui/responsive; legacy ui/layout-and-input resolves to that lesson. Unknown IDs report available IDs instead of a bare error.';
tools.find(tool=>tool.name==='texture_build').description+=' Available dependencies: NumPy and Python standard library; Pillow/PIL is not bundled or needed. gpt_texture.resize(field,size) downsamples scalar/RGB/RGBA arrays; draw_texture also resizes a precomputed square field when output size differs. tex_curve accepts 8-512 samples (64-128 recommended). tex_stroke returns a signed distance field: convert it through tex_edge before composing alpha masks.';
tools.find(t=>t.name==='texture_build').description+=' Animated textures: gpt_texture.draw_flipbook(name,frame,grid=4,loop=False,fps=24,padding=4), frame(size,t) returns alpha/RGB/RGBA, t=0..1. Packs a 1024 PNG and diagnostics/settings in textures.json plus name.flipbook.json. Use grid 2/4/8. gpt_texture.render_flipbook(name,grid=4,loop=False,fps=24,padding=4,start=None,end=None) renders your bpy scene through scene.camera and packs it; saves/restores its render settings. Set up only your own scene, use a bounded render workload. asset_preview shows the sheet. texture_preview stages it for Studio BEFORE uploading.';
const vfxTool=tools.find(tool=>tool.name==='vfx_reference');
for(const key of ['spark_texture','trail_texture'])vfxTool.inputSchema.properties[key]={type:'string',pattern:'^rbxassetid://[1-9][0-9]{0,15}$'};
vfxTool.description+=' Optional spark_texture and trail_texture accept actual uploaded IDs from texture_upload; inspect their shape/UV behavior in Studio.';
const textureUri='^(?:rbxassetid://[1-9][0-9]{0,15}|rbxasset://textures/gpt-studio/[a-f0-9]{64}\\.png)$';
for(const name of ['flame_texture','glint_texture'])tools.find(t=>t.name==='vfx_flame_reference').inputSchema.properties[name].pattern=textureUri;
for(const name of ['spark_texture','trail_texture'])vfxTool.inputSchema.properties[name].pattern=textureUri;
tools.find(t=>t.name==='vfx_flame_reference').description+=' During iteration accepts content-hashed local IDs from texture_preview. Replace all local preview IDs with real uploaded IDs before delivery.';
tools.find(t=>t.name==='vfx_flame_reference').description=tools.find(t=>t.name==='vfx_flame_reference').description.replace('Requires actual uploaded flame_texture; generate an original flame mask, inspect and upload first.','Requires an original flame_texture: use texture_preview during iteration, then upload the settled maps.');
tools.find(t=>t.name==='texture_generate').description=tools.find(t=>t.name==='texture_generate').description.replace('Inspect asset_preview then texture_upload for actual Roblox IDs.','Inspect asset_preview, then texture_preview for local Studio iteration; texture_upload publishes final maps.');
iconTool.inputSchema.properties.render_style = renderStyleSchema;
iconTool.description += ' Saved render preferences apply by default. render_style overrides preset (studio/vivid/clean), lighting (auto/soft/crisp/rim/flat) and outline/halo/sparkles/glow/gloss per render. Effects and gloss affect PNGs only; exported meshes retain their materials. Preview the actual result.';
const settingsFile = path.join(DATA, 'settings.json');
async function savedRenderStyle() {
  const settings = await fs.readFile(settingsFile, 'utf8').then(JSON.parse).catch(() => ({}));
  try { return resolveRenderStyle(settings.renderStyle); } catch { return resolveRenderStyle(); }
}
async function blenderPath() {
  const settings = await fs.readFile(settingsFile, 'utf8').then(JSON.parse).catch(() => ({}));
  return findBlender(settings.blenderPath);
}
export function blenderWrapper(python, folder) {
  return `import bpy, os, json\nOUTPUT_DIR = ${JSON.stringify(folder)}\nos.makedirs(OUTPUT_DIR, exist_ok=True)\n` + python + '\n' + renderEffectsPython + `
# Export evaluated scene objects, excluding render-only cameras and lights.
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUTPUT_DIR, 'scene.blend'))
export_errors = []
try:
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUTPUT_DIR, 'model.glb'), export_format='GLB', export_cameras=False, export_lights=False, export_animations=True)
except Exception as e:
    export_errors.append('GLB: ' + str(e))
try:
    bpy.ops.export_scene.fbx(filepath=os.path.join(OUTPUT_DIR, 'model.fbx'), object_types={'MESH', 'ARMATURE', 'EMPTY'}, add_leaf_bones=False, axis_forward='-Z', axis_up='Y', bake_anim=True, bake_anim_use_all_bones=True, bake_anim_use_all_actions=False, bake_anim_use_nla_strips=False, bake_anim_simplify_factor=0)
except Exception as e:
    export_errors.append('FBX: ' + str(e))
scene = bpy.context.scene
if scene.camera:
    scene.render.filepath = os.path.join(OUTPUT_DIR, 'preview.png')
    scene.render.image_settings.file_format = 'PNG'
    render_options=globals().get('GPT_STUDIO_RENDER_OPTIONS',{})
    render_materials=gpt_render_materials(render_options)
    try:
        bpy.ops.render.render(write_still=True)
    finally:
        gpt_restore_materials(render_materials)
    gpt_finish_icon(scene.render.filepath,render_options)
    if 'ICON_SIZES' in globals():
        original=bpy.data.images.load(os.path.join(OUTPUT_DIR,'preview.png'),check_existing=False)
        for size in ICON_SIZES:
            image=original.copy(); image.scale(size,size); image.filepath_raw=os.path.join(OUTPUT_DIR,'icon-'+str(size)+'.png'); image.file_format='PNG'; image.save(); bpy.data.images.remove(image)
        bpy.data.images.remove(original)
else:
    export_errors.append('Preview: no camera in scene. Add and assign a camera for visual verification.')
with open(os.path.join(OUTPUT_DIR, 'manifest.json'), 'w', encoding='utf-8') as f:
    json.dump({'objects': len([o for o in scene.objects if o.type == 'MESH']), 'triangles': sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in scene.objects if o.type == 'MESH'), 'rigs': [{'name':o.name,'bones':[b.name for b in o.data.bones]} for o in scene.objects if o.type=='ARMATURE'], 'nodes':[o.name for o in scene.objects if o.type in {'MESH','ARMATURE','EMPTY'}], 'animations':[{'name':a.name,'frames':list(a.frame_range)} for a in bpy.data.actions], 'fps':scene.render.fps, 'start':scene.frame_start, 'end':scene.frame_end, 'loop':globals().get('LOOP_HINT',False), 'animation_review':globals().get('ANIMATION_REVIEW'), 'warnings': export_errors}, f)
print('STUDIO_CODEX_BUILD_COMPLETE')
`;
}
async function call(name, args) {
  if (name === 'r6_motion_code') return { content: [{ type: 'text', text: JSON.stringify(r6MotionCode()) }] };
  if (name === 'motion_audit_code') {
    return { content: [{ type: 'text', text: JSON.stringify({
      status: 'recipe_only', code: motionAuditCode(args),
      next: 'Execute in the intended playing Client while the take runs. Nothing has been inspected yet.'
    }) }] };
  }
  if (name === 'short_character') return { content:[{type:'text',text:JSON.stringify(await shortCharacter(shortWorkspace,args))}] };
  if (name === 'short_voice') return { content:[{type:'text',text:JSON.stringify(await shortVoice(shortWorkspace,args))}] };
  if (name === 'short_retime') return { content:[{type:'text',text:JSON.stringify(await shortRetime(DATA,shortWorkspace,args))}] };
  if (name === 'short_render') return { content:[{type:'text',text:JSON.stringify(await shortRender(DATA,shortWorkspace,args))}] };
  if (name === 'short_release_check') {
    const { report, images } = await shortReleaseCheck(shortWorkspace,args);
    return { content:[{type:'text',text:JSON.stringify(report)},...images] };
  }
  if (name === 'short_preview') {
    const { report, images } = await shortPreview(shortWorkspace,args);
    return { content:[{type:'text',text:JSON.stringify(report)},...images] };
  }
  if(name==='building_reference'){const {report,png}=await buildingReference(DATA,args);return {content:[{type:'text',text:JSON.stringify(report)},...(png?[{type:'image',mimeType:'image/png',data:png.toString('base64')}]:[])]};}
  if(name==='mesh_persistence_audit_code')return {content:[{type:'text',text:JSON.stringify({status:'recipe_only',code:meshPersistenceAuditCode(args),next:'Run this read-only code in actual Edit and authorized Client/Server contexts; compare sources and inspect client screenshots. No audit has run yet.'})}]};
  if(name==='environment_plan'){
    if(args.action==='draw'){const r=await environmentDrawing(DATA,args);return {content:[{type:'text',text:JSON.stringify(r.report)},{type:'image',mimeType:'image/png',data:r.png.toString('base64')}]};}
    return {content:[{type:'text',text:JSON.stringify(await environmentPlan(DATA,args))}]};
  }
  if(name==='placement_audit_code')return {content:[{type:'text',text:JSON.stringify({status:'recipe_only',code:placementAuditCode(args),scope:'Execute read-only in actual Studio Edit mode. Nothing has been inspected yet; interpret bounded candidates visually.'})}]};
  if(name==='animation_reference')return {content:[{type:'text',text:JSON.stringify(animationReference(args))}]};
  if(name==='texture_preview')return {content:[{type:'text',text:JSON.stringify(await stageTextures(DATA,args))}]};
  if(name==='vfx_player_install')return {content:[{type:'text',text:JSON.stringify(await installPlayer(args))}]};
  if(name==='vfx_capture')return {content:(await captureVfx(DATA,args)).content};
  if(name==='vfx_flame_reference')return {content:[{type:'text',text:JSON.stringify(flameReference(args))}]};
  if (name === 'texture_generate' || name === 'texture_build') return {content:[{type:'text',text:JSON.stringify(await generateTexture(DATA,args,await blenderPath()))}]};
  if (name === 'texture_upload') {const result=await uploadTextures(DATA,args);return {isError:result.status==='failed'||result.status==='partial',content:[{type:'text',text:JSON.stringify(result)}]};}
  if (name === 'development_reference') return { content: [{ type: 'text', text: JSON.stringify(developmentReference(args)) }] };
  if (name === 'text_literal') return { content: [{ type: 'text', text: JSON.stringify(textLiteral(args)) }] };
  if (name === 'lighting_audit_code') return { content: [{ type: 'text', text: JSON.stringify({ code: lightingAuditCode(args), status: 'recipe_only', execution: 'Execute through actual Studio tools, then inspect real screenshots. No scene inspection or change has occurred yet.' }) }] };
  if (name === 'vfx_reference') return { content: [{ type: 'text', text: JSON.stringify(vfxReference(args)) }] };
  if (name === 'design_reference') {
    const reference=designReference(args.style,args.spatial),guide=await designGuideImage(reference.profile?.id,DATA);
    return {content:[{type:'text',text:JSON.stringify(reference)},...(guide?[{type:'image',mimeType:'image/png',data:guide.toString('base64')}]:[])]};
  }
  if (name === 'gui_audit_code') return { content: [{ type: 'text', text: JSON.stringify({ code: guiAuditCode(args), status: 'recipe_only', execution: 'Run through an actual Studio code tool. No inspection has been performed yet.' }) }] };
  if (name === 'svg_icon') return { content: [{ type: 'text', text: JSON.stringify(await renderSvgIcon(DATA, args)) }] };
  if (name === 'toolbox_mesh_import_code') return { content: [{ type: 'text', text: JSON.stringify({ code: toolboxMeshImportCode(args), status: 'recipe_only', execution: 'Run in Studio edit mode using its actual available code execution tool. No import has been performed.' }) }] };
  if (name === 'blender_info') return { content: [{ type: 'text', text: JSON.stringify({ executable: await blenderPath(), output: path.join(DATA, 'assets'), installed: !!(await blenderPath()), renderStyle: await savedRenderStyle() }) }] };
  if (name === 'blender_preview' || name === 'asset_preview') {
    if (!/^[0-9a-f-]{36}$/.test(args.job_id || '')) throw new Error('Invalid job ID');
    const filename=name==='asset_preview'?(args.file||'preview.png'):'preview.png';
    if(typeof filename!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,95}\.png$/.test(filename))throw new Error('Use a generated PNG filename');
    const base=await fs.realpath(path.join(DATA,'assets'));
    const file = await fs.realpath(contained(base, `${args.job_id}/${filename}`));
    if(path.relative(base,file).startsWith('..')||path.isAbsolute(path.relative(base,file)))throw new Error('Preview is outside app data');
    const image = await fs.readFile(file);
    if (image.length > 12 * 1024 * 1024) throw new Error('Preview too large. Render at a smaller resolution.');
    return { content: [{ type: 'image', mimeType: 'image/png', data: image.toString('base64') }] };
  }
  if (!['blender_build','blender_render_icon','blender_animate'].includes(name)) throw new Error('Unknown tool');
  if (args.source_file) args.source_file = await sourceAsset(DATA, args.source_file);
  if (name === 'blender_render_icon') {
    args.render_style = resolveRenderStyle(args.render_style, await savedRenderStyle());
    args.python = renderIconScript(args);
  }
  if (name === 'blender_animate') args.python = animateScript(args);
  if (typeof args.python !== 'string' || args.python.length > 200000) throw new Error('Invalid Python script');
  const blender = await blenderPath();
  if (!blender) throw new Error('Blender is not installed. Install it from blender.org or set Blender path in GPT Studio settings.');
  const id = randomUUID(), folder = path.join(DATA, 'assets', id);
  await fs.mkdir(folder, { recursive: true });
  const script = path.join(folder, 'build.py');
  await fs.writeFile(script, blenderWrapper(args.python, folder));
  const result = await capture(blender, ['--background', '--factory-startup', '--disable-autoexec', '--python-exit-code', '1', '--python', script], { cwd: folder, timeout: 300000, limit: 4 * 1024 * 1024 });
  const manifest = await fs.readFile(path.join(folder, 'manifest.json'), 'utf8').then(JSON.parse).catch(() => null);
  const sheet=manifest?.animation_review?await animationSheet(folder,manifest.animation_review):null;
  const files = [];
  for (const file of ['scene.blend', 'model.glb', 'model.fbx', 'preview.png','shot.mp4','shot.mov','poses.png','animation-review.json','icon-128.png','icon-256.png','icon-512.png',...(manifest?.animation_review?.frames||[]).map(f=>f.file)]) if (await exists(path.join(folder, file))) files.push({ name: file, path: path.join(folder, file) });
  const metadata = { kind: name === 'blender_animate' ? 'animation' : name === 'blender_render_icon' ? args.kind || 'icon' : 'model', label: String(args.name || 'Model').slice(0, 100) };
  if (name === 'blender_render_icon') metadata.renderStyle = args.render_style;
  await fs.writeFile(path.join(folder, 'asset.json'), JSON.stringify(metadata));
  const failed = result.code !== 0 || !!manifest?.warnings?.length || !manifest;
  return { isError: failed, content: [{ type: 'text', text: JSON.stringify({ job_id: id, ...metadata, files, manifest, exitCode: result.code, log: (result.stdout + '\n' + result.stderr).slice(-12000), import: 'Models: Studio 3D Importer > model.fbx. Rig animation: Animation Editor > Import > FBX on a compatible rig, inspect playback, then publish through Studio if requested. PNG icons require uploading to Roblox; ViewportFrame requires no image upload. Export does not mean insertion or publication.' }) },...(sheet?[{type:'image',mimeType:'image/png',data:sheet.toString('base64')}]:[])] };
}
const lines = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let busy = false;
lines.on('line', async line => {
  let request;
  try { request = JSON.parse(line); } catch { return; }
  if (request.id === undefined) return;
  const respond = value => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, ...value }) + '\n');
  try {
    if (request.method === 'initialize') return respond({ result: { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'studio-assets', version: '0.1.0' } } });
    if (request.method === 'ping') return respond({ result: {} });
    if (request.method === 'tools/list') return respond({ result: { tools } });
    if (request.method !== 'tools/call') return respond({ error: { code: -32601, message: 'Method not found' } });
    const building = ['blender_build','blender_render_icon','blender_animate','texture_generate','texture_build'].includes(request.params.name);
    if (busy && building) throw new Error('A Blender build is already running');
    if (building) busy = true;
    try { respond({ result: await call(request.params.name, request.params.arguments || {}) }); }
    finally { if (building) busy = false; }
  } catch (e) { respond({ result: { isError: true, content: [{ type: 'text', text: e.message }] } }); }
});
