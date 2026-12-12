export const RENDER_PRESETS = ['studio', 'vivid', 'clean'];
export const RENDER_LIGHTS = ['auto', 'soft', 'crisp', 'rim', 'flat'];
export const RENDER_EFFECTS = ['outline', 'halo', 'sparkles', 'glow', 'gloss'];
const presets = {
  studio: { outline: false, halo: false, sparkles: false, glow: false, gloss: false },
  vivid: { outline: true, halo: true, sparkles: true, glow: true, gloss: true },
  clean: { outline: false, halo: false, sparkles: false, glow: false, gloss: false }
};

// A preset change resets effects; explicit per-render choices override the saved defaults.
export function resolveRenderStyle(change = {}, saved = {}) {
  for (const input of [saved, change]) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid render style');
    for (const key of Object.keys(input)) if (!['preset', 'lighting', ...RENDER_EFFECTS].includes(key)) throw new Error('Unknown render option');
    if ('preset' in input && !RENDER_PRESETS.includes(input.preset)) throw new Error('Invalid render preset');
    if ('lighting' in input && !RENDER_LIGHTS.includes(input.lighting)) throw new Error('Invalid render lighting');
    for (const key of RENDER_EFFECTS) if (key in input && typeof input[key] !== 'boolean') throw new Error('Invalid render effect');
  }
  const preset = change.preset ?? saved.preset ?? 'studio';
  const base = { preset, lighting: saved.lighting ?? 'auto', ...presets[preset] };
  return { ...base, ...('preset' in change ? {} : saved), ...change };
}

export const renderStyleSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    preset: { type: 'string', enum: RENDER_PRESETS },
    lighting: { type: 'string', enum: RENDER_LIGHTS },
    ...Object.fromEntries(RENDER_EFFECTS.map(key => [key, { type: 'boolean' }]))
  }
};

// Original studio rigs. Positions and sizes are normalized to the asset bounds.
export function renderRig(style) {
  const lighting = style.lighting === 'auto' ? ({ studio: 'soft', vivid: 'crisp', clean: 'flat' }[style.preset]) : style.lighting;
  const rigs = {
    soft: [[[-.8,-1,1.3],1000,[.9,.95,1],1.4],[[1,-.4,.5],600,[1,.94,.85],1.8],[[.3,1,1],1000,[.8,.9,1],1.1]],
    crisp: [[[-.65,-1,1.2],1400,[1,.96,.88],.55],[[1,-.25,.6],450,[.7,.84,1],1.2],[[.4,1,.9],1500,[.84,.94,1],.6]],
    rim: [[[-.8,-1,1],650,[.8,.89,1],.9],[[1,-.4,.2],180,[.9,.95,1],1.5],[[.35,1,1.1],1800,[1,.8,.58],.6]],
    flat: [[[0,-1,1],900,[1,1,1],2.3],[[1,-.6,.4],750,[1,1,1],2.5],[[-1,.3,.7],700,[1,1,1],2]]
  };
  return { lighting, lights: rigs[lighting], exposure: style.preset === 'vivid' ? .25 : 0 };
}
