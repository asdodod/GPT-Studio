import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { atomicJson, contained, DATA } from './runtime.js';
import { capture } from './process.js';

const ADAM = 'pNInz6obpgDQGcFmaJgB';
const KOKORO_ADAM = 'am_adam';
const REWIND_ORIGIN = 'https://api.rewind.ai';
const WHISPER_MODEL = 'ggml-base.en-q5_1.bin';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const maxSeconds = 120;
const rate = 30;
const videoKinds = { '.mp4': 'mov', '.mov': 'mov', '.m4v': 'mov', '.webm': 'matroska', '.mkv': 'matroska', '.png': 'png_pipe', '.jpg': 'jpeg_pipe', '.jpeg': 'jpeg_pipe', '.webp': 'webp_pipe' };
const audioKinds = { '.mp3': 'mp3', '.wav': 'wav', '.m4a': 'mov', '.aac': 'aac' };
const imageKinds = new Set(['png_pipe', 'jpeg_pipe', 'webp_pipe']);
const exists = file => fs.stat(file).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });

function number(value, min, max, label) {
  if (!Number.isFinite(value) || value < min || value > max) throw new Error('Invalid ' + label);
  return value;
}

function wordList(words) {
  if (!Array.isArray(words) || !words.length || words.length > 800) throw new Error('Expected 1–800 timed words');
  let previous = -1;
  return words.map(({ text, start, end }) => {
    number(start, 0, maxSeconds, 'word start');
    number(end, start, maxSeconds, 'word end');
    if (start <= previous || end <= start || typeof text !== 'string' || !text.trim() || text.length > 64 || /\s/.test(text.trim()) || /[\x00-\x1f]/.test(text)) {
      throw new Error('Provide one visible word per timing entry, with increasing times');
    }
    previous = start;
    return { text: text.trim(), start, end };
  });
}

export function alignmentWords(alignment) {
  const { characters, character_start_times_seconds: starts, character_end_times_seconds: ends } = alignment || {};
  if (!Array.isArray(characters) || starts?.length !== characters.length || ends?.length !== characters.length) throw new Error('ElevenLabs did not return usable speech alignment');
  const words = [];
  let current;
  for (const [index, char] of characters.entries()) {
    if (typeof char !== 'string') throw new Error('Invalid alignment character');
    if (!char.trim()) { current = undefined; continue; }
    if (!current) {
      current = { text: '', start: starts[index], end: ends[index] };
      words.push(current);
    }
    current.text += char;
    current.end = ends[index];
  }
  return wordList(words);
}

function outputs(workspace) {
  if (!workspace || !path.isAbsolute(workspace)) throw new Error('A chat workspace is required');
  return path.join(workspace, 'shorts');
}

async function regularFile(root, file) {
  if (typeof file !== 'string' || !file || file.length > 1000) throw new Error('Expected a local media file');
  const relative = path.isAbsolute(file) ? path.relative(root, file) : file;
  const candidate = contained(root, relative);
  const [base, resolved] = await Promise.all([fs.realpath(root), fs.realpath(candidate)]);
  contained(base, path.relative(base, resolved));
  const info = await fs.lstat(candidate);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 512 * 1024 * 1024) throw new Error('Media must be a regular local file under 512 MB');
  return resolved;
}

async function mediaFile(data, workspace, file, formats) {
  const assetRelative = typeof file === 'string' && path.isAbsolute(file) ? path.relative(path.join(data, 'assets'), file) : '';
  const isAsset = assetRelative && /^[0-9a-f-]{36}[\\/]/.test(assetRelative);
  const absolute = await regularFile(isAsset ? path.join(data, 'assets') : workspace, file);
  const format = formats[path.extname(absolute).toLowerCase()];
  if (!format) throw new Error('Unsupported media extension: ' + path.extname(absolute));
  return { absolute, format, args: ['-protocol_whitelist','file','-f',format] };
}

function cleanEnv() {
  const env = { ...process.env };
  delete env.ELEVENLABS_API_KEY;
  delete env.REWIND_API_KEY;
  return env;
}

async function mediaCommand(name, args, options, useStderr = false) {
  try {
    const result = await capture(name, args, { ...options, env: cleanEnv(), limit: 128 * 1024 });
    if (result.code !== 0) throw new Error(name + ': ' + (result.stderr.trim().slice(-900) || 'exited with code ' + result.code));
    return useStderr ? result.stderr : result.stdout;
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Install FFmpeg with ffmpeg and ffprobe available on PATH, then reopen GPT Studio.');
    throw error;
  }
}

const ffmpeg = (args, cwd, timeout = 90_000) => mediaCommand('ffmpeg', ['-nostdin','-hide_banner','-v','error','-y',...args], { cwd, timeout });
const ffprobe = async (media, entries) => JSON.parse(await mediaCommand('ffprobe', [
  '-v','error',...media.args,'-show_entries',entries,'-of','json',media.absolute
], { timeout: 15_000 }));

const voiceRequests = new Map();
const rewindRequests = new Map();

async function rewindBody(response, limit) {
  if (Number(response.headers.get('content-length')) > limit) throw new Error('Rewind response is too large');
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.byteLength;
    if (length > limit) throw new Error('Rewind response is too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, length);
}

function rewindAudioUrl(value) {
  const url = typeof value === 'string' ? URL.parse(value, REWIND_ORIGIN) : null;
  if (!url || url.origin !== REWIND_ORIGIN || url.username || url.password || !/^\/files\/[a-zA-Z0-9_-]+\.mp3$/.test(url.pathname)) {
    throw new Error('Rewind did not return an MP3 download on its API host');
  }
  return url;
}

async function downloadRewindAudio(folder, text, voice) {
  const raw = path.join(folder, 'original.mp3');
  if (await exists(raw)) return raw;
  await fs.mkdir(folder, { recursive: true });
  const download = path.join(folder, 'download.json');
  let audioUrl;
  if (await exists(download)) {
    audioUrl = rewindAudioUrl(JSON.parse(await fs.readFile(download, 'utf8')).audio_url);
  } else {
    const key = process.env.REWIND_API_KEY;
    if (!key) throw new Error('REWIND_API_KEY is not configured for GPT Studio');
    const response = await fetch(REWIND_ORIGIN + '/v1/tts/', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(65_000),
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ text, model: 'hexgrad/kokoro-82m', voice, speed: 1, format: 'mp3' })
    });
    if (!response.ok) {
      const reason = ({ 401: 'check the API key', 402: 'check the token balance', 403: 'check API access and token balance', 429: 'rate or account limit reached' })[response.status] || 'request rejected';
      throw new Error('Rewind HTTP ' + response.status + ': ' + reason);
    }
    const result = JSON.parse(await rewindBody(response, 64 * 1024));
    audioUrl = rewindAudioUrl(result.audio_url);
    await atomicJson(download, { audio_url: audioUrl.href });
  }
  const response = await fetch(audioUrl, { redirect: 'error', signal: AbortSignal.timeout(35_000) });
  if (!response.ok) throw new Error('Rewind MP3 download HTTP ' + response.status + '. The synthesis result was saved for retry.');
  const audio = await rewindBody(response, 8_000_000);
  if (audio.length < 64 || (audio.subarray(0, 3).toString() !== 'ID3' && !(audio[0] === 0xff && (audio[1] & 0xe0) === 0xe0))) {
    throw new Error('Rewind download is not MP3 audio');
  }
  const temporary = raw + '.' + randomUUID() + '.tmp';
  try {
    await fs.writeFile(temporary, audio);
    await fs.rename(temporary, raw);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return raw;
}

async function rewindSource(folder, text, voice, data) {
  if (rewindRequests.has(folder)) return rewindRequests.get(folder);
  const generate = async () => {
    const raw = await downloadRewindAudio(folder, text, voice);
    const measured = path.join(folder, 'speech-timing.json');
    try {
      if (await exists(measured)) return { raw, timing: JSON.parse(await fs.readFile(measured, 'utf8')) };
      const timing = await rewindTiming(raw, text, data);
      await atomicJson(measured, timing);
      return { raw, timing };
    } catch (error) {
      return { raw, timingError: error.message };
    }
  };
  const pending = generate();
  rewindRequests.set(folder, pending);
  try { return await pending; }
  finally { rewindRequests.delete(folder); }
}

function whisperWords(srt, script) {
  const pattern = /^(\d\d):(\d\d):(\d\d),(\d{3}) --> (\d\d):(\d\d):(\d\d),(\d{3})$/;
  const seconds = ([hours, minutes, whole, ms]) => Number(hours) * 3600 + Number(minutes) * 60 + Number(whole) + Number(ms) / 1000;
  const words = [];
  for (const block of srt.trim().split(/\r?\n\r?\n/)) {
    const [, time, ...lines] = block.split(/\r?\n/);
    const match = pattern.exec(time);
    if (!match) throw new Error('Whisper returned no usable subtitle cues');
    const text = lines.join(' ').trim();
    if (/[\p{L}\p{N}]/u.test(text)) words.push({ text, start: seconds(match.slice(1, 5)), end: seconds(match.slice(5)) });
  }
  const observed = wordList(words);
  const sourceWords = script.split(/\s+/).filter(text => /[\p{L}\p{N}]/u.test(text));
  const normalize = word => word.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const matched = observed.length === sourceWords.length && observed.every((word, i) => normalize(word.text) === normalize(sourceWords[i]));
  return { words: matched ? wordList(observed.map((word, i) => ({ ...word, text: sourceWords[i] }))) : observed, matched };
}

async function rewindTiming(raw, text, data) {
  const dir = path.join(data, 'speech-models');
  if (!await exists(path.join(dir, WHISPER_MODEL))) throw new Error('Install the local Whisper model ' + WHISPER_MODEL + ' under the GPT Studio speech-models folder');
  const srt = await mediaCommand('ffmpeg', [
    '-nostdin','-hide_banner','-v','error','-protocol_whitelist','file','-f','mp3','-i',raw,
    '-filter_threads','4','-af',`whisper=model=${WHISPER_MODEL}:language=en:max_len=1:queue=26:use_gpu=false:format=srt:destination='pipe\\:1'`,
    '-f','null','-'
  ], { cwd: dir, timeout: 90_000 });
  return whisperWords(srt, text);
}

export async function shortVoice(workspace, { text, speed = 1.12, pitch = 1, voice_id, provider } = {}) {
  if (typeof text !== 'string' || !text.trim() || text.length > 3500) throw new Error('Narration must contain 1–3500 characters');
  const legacyVoiceId = typeof voice_id === 'string' && /^[a-zA-Z0-9]{16,30}$/.test(voice_id);
  const kokoroConfigured = process.env.REWIND_API_KEY || typeof voice_id === 'string' && voice_id.includes('_');
  provider ??= !legacyVoiceId && kokoroConfigured ? 'rewind' : 'elevenlabs';
  if (!['rewind', 'elevenlabs'].includes(provider)) throw new Error('Select Rewind or ElevenLabs for narration');
  const rewind = provider === 'rewind';
  const defaultVoice = rewind ? KOKORO_ADAM : ADAM;
  voice_id ??= defaultVoice;
  if (typeof voice_id !== 'string' || !(rewind ? /^(?:am|af|bm|bf)_[a-z]+$/ : /^[a-zA-Z0-9]{16,30}$/).test(voice_id)) {
    throw new Error(rewind ? 'Use an English Kokoro voice ID such as am_adam' : 'Use a valid ElevenLabs voice ID');
  }
  text = text.trim();
  number(speed, .8, 1.5, 'voice speed');
  number(pitch, -4, 4, 'pitch semitones');
  const digest = createHash('sha256').update(JSON.stringify({ text, speed, pitch, voice_id, version: 1, ...(rewind && { provider }) })).digest('hex');
  const folder = path.join(outputs(workspace), 'voice-' + digest);
  if (voiceRequests.has(folder)) return voiceRequests.get(folder);
  const generate = async () => {
    const manifest = path.join(folder, 'voice.json');
    if (await exists(manifest)) return { ...JSON.parse(await fs.readFile(manifest, 'utf8')), manifest, cached: true };
    await mediaCommand('ffmpeg',['-version'],{ timeout: 5000 });
    await fs.mkdir(folder, { recursive: true });
    let raw = path.join(folder, 'original.mp3');
    const alignmentFile = path.join(folder, 'alignment.json');
    let original, timingError, timingWarning;
    if (rewind) {
      const sourceDigest = createHash('sha256').update(JSON.stringify({ text, voice_id, version: 1 })).digest('hex');
      const sourceFolder = path.join(outputs(workspace), 'rewind-source-' + sourceDigest);
      const source = await rewindSource(sourceFolder, text, voice_id, DATA);
      raw = source.raw;
      timingError = source.timingError;
      if (source.timing) {
        const { timing } = source;
        original = wordList(timing.words);
        if (!timing.matched) timingWarning = 'Some recognized words differ from the script. Check the captions against the audio before export.';
      }
    } else if (await exists(alignmentFile) && await exists(raw)) {
      original = wordList(JSON.parse(await fs.readFile(alignmentFile, 'utf8')));
    } else {
      if (!process.env.ELEVENLABS_API_KEY) throw new Error('ELEVENLABS_API_KEY is not configured for GPT Studio. Configure a voice provider or supply local narration.');
      const response = await fetch('https://api.elevenlabs.io/v1/text-to-speech/' + voice_id + '/with-timestamps?output_format=mp3_44100_128', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(65_000),
        headers: { 'xi-api-key': process.env.ELEVENLABS_API_KEY, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ text, model_id: 'eleven_multilingual_v2' })
      });
      if (!response.ok) {
        const reason = ({ 401: 'check the API key and credits', 403: 'check voice and API-key permissions', 429: 'rate or account limit reached' })[response.status] || 'request rejected';
        throw new Error('ElevenLabs HTTP ' + response.status + ': ' + reason);
      }
      const result = await response.json();
      original = alignmentWords(result.alignment || result.normalized_alignment);
      if (typeof result.audio_base64 !== 'string' || result.audio_base64.length > 8_000_000) throw new Error('Invalid voice audio from ElevenLabs');
      await fs.writeFile(raw, Buffer.from(result.audio_base64, 'base64'));
      await atomicJson(alignmentFile, original);
    }
    const pitchedRate = Math.round(44100 * 2 ** (pitch / 12));
    const tempo = speed * 44100 / pitchedRate;
    const audio_file = path.join(folder, 'narration.wav');
    await ffmpeg(['-protocol_whitelist','file','-f','mp3','-i',raw,'-af',
      'aresample=44100,asetrate=' + pitchedRate + ',aresample=44100,atempo=' + tempo.toFixed(8),
      '-map','0:a:0','-ac','1','-c:a','pcm_s16le',audio_file], folder, 30_000);
    const take = { audio_file, provider: rewind ? 'Rewind' : 'ElevenLabs', voice_id, voice: voice_id === defaultVoice ? 'Adam' : voice_id, speed, pitch };
    if (!original) return { ...take, status: 'voiced_unaligned', timing_error: timingError };
    const report = { ...take, status: 'voiced', manifest,
      timing_source: rewind ? 'local_whisper' : 'elevenlabs_alignment',
      ...(timingWarning && { timing_warning: timingWarning }),
      words: original.map(({ text, start, end }) => ({ text, start: start / speed, end: end / speed })) };
    await atomicJson(manifest, report);
    return report;
  };
  const pending = generate();
  voiceRequests.set(folder, pending);
  try { return await pending; }
  finally { voiceRequests.delete(folder); }
}

function timecode(seconds, ass = false) {
  const unit = ass ? 100 : 1000;
  const value = Math.round(seconds * unit);
  const pad = (n, digits = 2) => String(n).padStart(digits, '0');
  const h = Math.floor(value / (unit * 3600));
  const m = pad(Math.floor(value / (unit * 60)) % 60);
  const s = pad(Math.floor(value / unit) % 60);
  return (ass ? h : pad(h)) + ':' + m + ':' + s + (ass ? '.' : ',') + pad(value % unit, ass ? 2 : 3);
}

const safeAss = text => text.replace(/[\\{}]/g, char => ({ '\\': '＼', '{': '｛', '}': '｝' })[char]);

async function localVoiceRecord(workspace, file) {
  const manifest = await regularFile(workspace, file);
  if (path.basename(manifest).toLowerCase() !== 'voice.json' || (await fs.stat(manifest)).size > 256 * 1024) {
    throw new Error('Expected a local GPT Studio voice.json');
  }
  const source = JSON.parse(await fs.readFile(manifest,'utf8'));
  if (typeof source.audio_file !== 'string') throw new Error('Voice record has no audio file');
  return source;
}

export async function shortRetime(data, workspace, {
  voice_record, audio_file, words, speed = 1.36, speed_mode = 'relative', change_pitch = true, caption_case = 'source'
} = {}) {
  number(speed, .5, 2, 'playback speed');
  if (!['relative','absolute'].includes(speed_mode) || typeof change_pitch !== 'boolean' || !['source','clip_first_upper'].includes(caption_case)) throw new Error('Invalid retime settings');
  let source;
  if (voice_record !== undefined) {
    if (audio_file !== undefined || words !== undefined) throw new Error('Choose a voice record or an audio file with its word timings');
    source = await localVoiceRecord(workspace, voice_record);
    audio_file = source.audio_file;
    words = source.words;
  }
  const sourceSpeed = source?.speed ?? 1;
  if (speed_mode === 'absolute') {
    if (!source || !Number.isFinite(source.speed) || source.speed <= 0) throw new Error('Absolute speed requires a voice record with its current speed');
    speed = number(speed / sourceSpeed, .5, 2, 'relative playback factor');
  }
  words = wordList(words);
  const audio = await mediaFile(data, workspace, audio_file, audioKinds);
  const probe = await ffprobe(audio, 'format=duration:stream=codec_type');
  if (!probe.streams?.some(stream => stream.codec_type === 'audio')) throw new Error('Source file has no audio');
  const originalDuration = number(Number(probe.format?.duration), .1, maxSeconds, 'source duration');
  const lastWord = Math.max(...words.map(word => word.end));
  if (lastWord > originalDuration + .13 || words.at(-1).start >= originalDuration) throw new Error('Input word timings extend past this audio take');
  if (originalDuration / speed > maxSeconds) throw new Error('The retimed take exceeds the short video limit');

  const sampleRate = 48000;
  const newRate = Math.round(sampleRate * speed);
  const actualSpeed = change_pitch ? newRate / sampleRate : speed;
  const filter = change_pitch
    ? 'aresample=' + sampleRate + ',asetrate=' + newRate + ',aresample=' + sampleRate
    : 'atempo=' + speed.toFixed(8) + ',aresample=' + sampleRate;
  const folder = path.join(outputs(workspace), 'retime-' + randomUUID());
  await fs.mkdir(folder, { recursive: true });
  const output = path.join(folder, 'narration.wav');
  await ffmpeg([...audio.args,'-i',audio.absolute,'-map','0:a:0','-af',filter,'-c:a','pcm_s16le',output],folder,45_000);
  const readback = await ffprobe({ absolute: output, args: ['-protocol_whitelist','file','-f','wav'] }, 'format=duration');
  const duration = number(Number(readback.format?.duration), .04, maxSeconds + .1, 'retimed duration');
  if (Math.abs(duration - originalDuration / actualSpeed) > (change_pitch ? .005 : .075)) {
    throw new Error('Retimed WAV duration does not match the requested speed');
  }
  const aligned = words.map(({text,start,end},index) => {
    if (caption_case === 'clip_first_upper') {
      text = text.toLowerCase();
      if (index === 0) text = text.replace(/\p{L}/u, letter => letter.toUpperCase());
    }
    return { text, start: start/actualSpeed, end: Math.min(end/actualSpeed,duration) };
  }).filter(word => word.end > word.start);
  if (!aligned.length) throw new Error('No usable word timings in the output audio');
  const subs = captions(aligned, [{ start:0, end:duration, start_word:0, next_word:aligned.length, caption_x:.5, caption_y:.58 }],1080,1920,1);
  const srt = path.join(folder,'captions.srt');
  const ass = path.join(folder,'captions.ass');
  await fs.writeFile(srt,subs.srt);
  await fs.writeFile(ass,subs.ass);
  const report = {
    status:'retimed', audio_file:output, srt, ass, manifest:path.join(folder,'voice.json'),
    source_audio:audio.absolute, original_duration:originalDuration, duration, relative_speed:actualSpeed,
    speed:sourceSpeed*actualSpeed, pitch:(source?.pitch ?? 0)+(change_pitch ? 12*Math.log2(actualSpeed) : 0),
    provider:source?.provider, voice:source?.voice, words:aligned
  };
  await atomicJson(report.manifest,report);
  return report;
}

function captions(words, shots, width, height, groupSize) {
  const nextStart = new Map(words.map((word, i) => [word, words[i+1]?.start ?? Infinity]));
  const ass = [
    '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: ' + width, 'PlayResY: ' + height, 'WrapStyle: 2', '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ['Style: Rant','Arial',Math.round(width*.069),'&H00FFFFFF','&H00FFFFFF','&H00101215','&H70101215',-1,0,0,0,100,100,0,0,1,Math.max(3,Math.round(width*.0075)),1,5,40,40,60,1].join(','),
    '', '[Events]', 'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
  ];
  const srt = [];
  for (const shot of shots) {
    const pos = '{\\pos(' + Math.round(width * shot.caption_x) + ',' + Math.round(height * shot.caption_y) + ')}';
    let chunk = [];
    const emit = () => {
      if (!chunk.length) return;
      for (const [index, word] of chunk.entries()) {
        const start = Math.max(shot.start, word.start);
        const end = Math.min(chunk[index + 1]?.start ?? word.end + .07, nextStart.get(word), shot.end);
        if (end - start < .01) continue;
        const visible = chunk.map((item, i) => (i === index && groupSize > 1 ? '{\\c&H73EBA2&}' + safeAss(item.text) + '{\\c}' : safeAss(item.text))).join(' ');
        ass.push('Dialogue: 0,' + timecode(start, true) + ',' + timecode(end, true) + ',Rant,,0,0,0,,' + pos + visible);
      }
      const head = chunk[0], tail = chunk.at(-1);
      srt.push([srt.length + 1, timecode(Math.max(head.start, shot.start)) + ' --> ' + timecode(Math.min(tail.end, nextStart.get(tail), shot.end)), chunk.map(word => word.text).join(' ')].join('\n'));
      chunk = [];
    };
    for (const word of words.slice(shot.start_word, shot.next_word)) {
      const length = chunk.reduce((sum, item) => sum + item.text.length + 1, word.text.length);
      if (chunk.length && (length > 22 || word.start - chunk.at(-1).end > .35)) emit();
      chunk.push(word);
      if (chunk.length === groupSize || /[.!?]$/.test(word.text)) emit();
    }
    emit();
  }
  return { ass: ass.join('\n') + '\n', srt: srt.join('\n\n') + '\n' };
}

async function assembleShot(shot, index, width, height, folder) {
  const duration = shot.end - shot.start;
  const size = width + ':' + height;
  const filter = [
    'scale=' + size + ':force_original_aspect_ratio=increase:force_divisible_by=2',
    'crop=' + size + ':(iw-ow)*' + shot.focus_x + ':(ih-oh)*' + shot.focus_y,
    'setsar=1', 'fps=' + rate, 'tpad=stop_mode=clone:stop_duration=0.15', 'format=yuv420p'
  ].join(',');
  const still = imageKinds.has(shot.media.format);
  if (!still) {
    const probe = await ffprobe(shot.media, 'format=duration:stream=codec_type');
    const length = Number(probe.format?.duration);
    if (!probe.streams?.some(stream => stream.codec_type === 'video') || !Number.isFinite(length) || length + .055 < shot.from + duration) {
      throw new Error('Shot ' + (index + 1) + ' needs ' + duration.toFixed(2) + ' seconds of picture after its in point');
    }
  }
  const name = 'shot-' + String(index + 1).padStart(2,'0') + '.mp4';
  await ffmpeg([...shot.media.args, ...(still ? ['-framerate',String(rate)] : ['-ss',String(shot.from)]),
    '-i',shot.media.absolute,'-t',duration.toFixed(6),'-vf',
    still ? filter.replace('stop_duration=0.15','stop_duration=' + duration.toFixed(6)) : filter,
    '-map','0:v:0','-an','-c:v','libx264','-preset','veryfast','-crf','17',name], folder);
  return name;
}

export async function shortRender(data, workspace, {
  label = 'Short', shots, words, audio_file, voice_record, group_size = 1, quality = 'draft'
} = {}) {
  if (typeof label !== 'string' || !label.trim() || label.length > 100) throw new Error('Provide a short video title');
  if (!Array.isArray(shots) || !shots.length || shots.length > 64 || shots[0]?.start_word !== 0) throw new Error('Supply 1–64 shots; the first starts at word 0');
  if (!Number.isInteger(group_size) || group_size < 1 || group_size > 4 || !['draft','final'].includes(quality)) throw new Error('Invalid caption group size or export quality');
  if (voice_record !== undefined) {
    if (audio_file !== undefined || words !== undefined) throw new Error('Pass the matched voice record or your own audio and timings');
    const source = await localVoiceRecord(workspace, voice_record);
    audio_file = source.audio_file;
    words = source.words;
  }
  words = wordList(words);
  const voice = audio_file ? await mediaFile(data, workspace, audio_file, audioKinds) : null;
  let audioDuration = 0;
  if (voice) {
    const probe = await ffprobe(voice, 'format=duration:stream=codec_type');
    if (!probe.streams?.some(stream => stream.codec_type === 'audio')) throw new Error('Narration file has no audio');
    audioDuration = number(Number(probe.format?.duration), .15, maxSeconds, 'audio duration');
    if (Math.max(...words.map(word => word.end)) > audioDuration + .13) throw new Error('Word timings extend past the end of narration');
  }
  const lastWordEnd = Math.max(...words.map(word => word.end));
  const duration = Math.ceil(Math.min(maxSeconds, Math.max(lastWordEnd + .14, audioDuration)) * rate) / rate;
  const timeline = [];
  for (const [i, shot] of shots.entries()) {
    const start_word = shot?.start_word;
    if (!Number.isInteger(start_word) || start_word < 0 || start_word >= words.length || (i > 0 && start_word <= shots[i-1].start_word)) throw new Error('Shot start_word values must be increasing valid zero-based indices');
    const media = await mediaFile(data, workspace, shot.file, videoKinds);
    timeline.push({
      media, start_word, start: i === 0 ? 0 : Math.round(words[start_word].start * rate) / rate,
      from: number(shot.from ?? 0, 0, maxSeconds, 'shot in point'),
      focus_x: number(shot.focus_x ?? .5, 0, 1, 'crop focus x'),
      focus_y: number(shot.focus_y ?? .5, 0, 1, 'crop focus y'),
      caption_x: number(shot.caption_x ?? .5, .3, .7, 'caption x'),
      caption_y: number(shot.caption_y ?? .58, .18, .8, 'caption y')
    });
  }
  for (const [i, shot] of timeline.entries()) {
    shot.end = timeline[i+1]?.start ?? duration;
    shot.next_word = timeline[i+1]?.start_word ?? words.length;
    if (shot.end - shot.start < .12) throw new Error('Shot ' + (i + 1) + ' is shorter than four frames');
  }
  const job_id = randomUUID();
  const folder = path.join(outputs(workspace), job_id);
  await fs.mkdir(folder, { recursive: true });
  const [width,height] = quality === 'final' ? [1080,1920] : [540,960];
  const subs = captions(words, timeline, width, height, group_size);
  await fs.writeFile(path.join(folder,'captions.ass'), subs.ass);
  await fs.writeFile(path.join(folder,'captions.srt'), subs.srt);
  const names = [];
  const deadline = Date.now() + 270_000;
  for (const [index, shot] of timeline.entries()) {
    if (Date.now() >= deadline) throw new Error('Render time limit reached. Export a draft or split the sequence into smaller batches.');
    names.push(await assembleShot(shot, index, width, height, folder));
  }
  await fs.writeFile(path.join(folder,'concat.txt'), names.map(name => "file '" + name + "'").join('\n') + '\n');
  await ffmpeg(['-f','concat','-safe','1','-i','concat.txt',...(voice ? [...voice.args,'-i',voice.absolute] : []),
    '-map','0:v:0',...(voice ? ['-map','1:a:0','-c:a','aac','-b:a','160k'] : []),
    '-vf','ass=captions.ass','-c:v','libx264','-preset','veryfast','-crf','18','-pix_fmt','yuv420p','-movflags','+faststart','video.mp4'], folder);
  const report = {
    status: 'short_rendered', job_id, label, video: path.join(folder,'video.mp4'), srt: path.join(folder,'captions.srt'),
    ass: path.join(folder,'captions.ass'), width, height, duration, quality, has_narration: !!voice,
    timing_source: voice_record !== undefined ? 'matched_voice_record' : voice ? 'supplied_words' : 'previz',
    caption_group_size: group_size,
    still_shots: timeline.filter(shot => imageKinds.has(shot.media.format)).length,
    cuts: timeline.map(({ start, end, start_word }) => ({ start, end, start_word }))
  };
  await atomicJson(path.join(folder,'render.json'), report);
  return report;
}

export async function shortVideoFile(workspace, jobId) {
  if (typeof jobId !== 'string' || !UUID.test(jobId)) throw new Error('Invalid short video id');
  const relative = path.join('shorts',jobId);
  await regularFile(workspace,path.join(relative,'render.json'));
  return regularFile(workspace,path.join(relative,'video.mp4'));
}

export async function shortPreview(workspace, { job_id, times } = {}) {
  const file = await shortVideoFile(workspace, job_id);
  const folder = path.dirname(file);
  const { duration } = JSON.parse(await fs.readFile(path.join(folder,'render.json'),'utf8'));
  times ??= [.08, .33, .66, .94].map(fraction => duration * fraction);
  if (!Array.isArray(times) || !times.length || times.length > 4) throw new Error('Preview 1–4 times');
  const images = [];
  const paths = [];
  for (const time of times) {
    number(time, 0, duration - .034, 'preview timestamp');
    const name = 'preview-' + Math.round(time * 1000) + '.jpg';
    await ffmpeg(['-ss',String(time),'-i',file,'-frames:v','1','-vf','scale=360:-2','-q:v','3',name], folder, 20_000);
    const imagePath = path.join(folder,name);
    paths.push(imagePath);
    images.push({ type: 'image', mimeType: 'image/jpeg', data: (await fs.readFile(imagePath)).toString('base64') });
  }
  return { report: { job_id, times, note: 'Sampled rendered frames. Full motion and voice require playback.' }, images, paths };
}

function subtitleTime(code) {
  const [hours, minutes, seconds, ms] = code.split(/[:,.]/).map(Number);
  return hours*3600 + minutes*60 + seconds + ms/1000;
}

function subtitleIssues(text, duration, expectSingle) {
  const cues = text.trim().split(/\r?\n\s*\r?\n/);
  let previousEnd = 0;
  let invalid = 0;
  let multiline = 0;
  for (const cue of cues) {
    const [, timing, ...lines] = cue.split(/\r?\n/);
    const match = timing?.match(/^(\d\d:\d\d:\d\d[,.]\d{3}) --> (\d\d:\d\d:\d\d[,.]\d{3})$/);
    if (!match || !lines.join('').trim()) { invalid++; continue; }
    const start = subtitleTime(match[1]), end = subtitleTime(match[2]);
    if (end <= start || start < previousEnd - .001 || end > duration + .055) invalid++;
    if (expectSingle && !/^\S+$/.test(lines.join(' ').trim())) multiline++;
    previousEnd = end;
  }
  return { cues: text.trim() ? cues.length : 0, invalid, multiword: multiline, last_end: previousEnd };
}

export async function shortReleaseCheck(workspace, { job_id, expect_narration = true } = {}) {
  if (typeof expect_narration !== 'boolean') throw new Error('Invalid narration expectation');
  const file = await shortVideoFile(workspace, job_id);
  const folder = path.dirname(file);
  const manifest = JSON.parse(await fs.readFile(path.join(folder,'render.json'),'utf8'));
  const probe = await ffprobe({ absolute:file, args:['-protocol_whitelist','file','-f','mov'] },
    'format=duration:stream=codec_type,codec_name,width,height,duration');
  const duration = number(Number(probe.format?.duration), .1, maxSeconds + .25, 'export duration');
  const image = probe.streams?.find(stream => stream.codec_type === 'video');
  const audio = probe.streams?.find(stream => stream.codec_type === 'audio');
  const blockers = [];
  if (manifest.quality !== 'final' || image?.width !== 1080 || image?.height !== 1920 || image.codec_name !== 'h264') {
    blockers.push('Expected a 1080×1920 H.264 final export');
  }
  if (Number(manifest.still_shots) >= (manifest.cuts?.length || 1)) blockers.push('All shots are stills; this looks like a storyboard export');
  if (expect_narration && !audio) blockers.push('Expected narration audio but no audio stream was found');
  if (audio) {
    const gap = Math.abs(Number(image?.duration) - Number(audio.duration));
    if (!Number.isFinite(gap) || gap > .75) blockers.push('Video and audio lengths differ by more than 0.75 s or are unreadable');
  }
  const srt = await regularFile(workspace,path.join('shorts',job_id,'captions.srt'));
  const captions = subtitleIssues(await fs.readFile(srt,'utf8'),duration,manifest.caption_group_size !== undefined && manifest.caption_group_size === 1);
  if (!captions.cues || captions.invalid || captions.multiword) blockers.push('SRT has missing, overlapping, out-of-range or unexpected grouped cues');

  const diagnostics = await mediaCommand('ffmpeg', [
    '-nostdin','-hide_banner','-v','info','-protocol_whitelist','file','-i',file,
    '-vf','blackdetect=d=0.35:pix_th=0.10:pic_th=0.98,crop=iw:ih*0.5:0:ih*0.03,freezedetect=n=-55dB:d=1.1',
    ...(audio ? ['-af','silencedetect=n=-42dB:d=0.5'] : []),'-f','null','-'
  ],{ cwd:folder, timeout:90_000 },true);
  const black = [...diagnostics.matchAll(/black_start:([\d.]+)\s+black_end:([\d.]+)/g)]
    .slice(0,12).map(m => ({ from:Number(m[1]), to:Number(m[2]) }));
  const silence = [...diagnostics.matchAll(/silence_end:\s*([\d.]+)\s+\|\s+silence_duration:\s*([\d.]+)/g)]
    .slice(0,12).map(m => ({ from:Math.max(0,Number(m[1])-Number(m[2])), to:Number(m[1]) }));
  const frozen = [...diagnostics.matchAll(/lavfi\.freezedetect\.freeze_start:\s*([\d.]+)/g)]
    .slice(0,12).map(m => Number(m[1]));
  if (expect_narration && audio && silence.some(s => s.from < .1 && s.to >= duration - .1)) blockers.push('The narration track is essentially silent');
  const times = [Math.min(.7,duration*.15), duration*.50, duration*.92];
  if (black.length) times.push((black[0].from+black[0].to)/2);
  else if (frozen.length) times.push(frozen[0]+.5);
  const samples = await shortPreview(workspace,{ job_id, times:times.map(t => Math.min(t,duration-.05)) });
  return {
    report:{ status:blockers.length ? 'needs_repair' : 'technical_checks_passed', job_id, video:file,
      duration, width:image?.width, height:image?.height, has_audio:!!audio, timing_source:manifest.timing_source,
      captions, blockers, black_candidates:black, silence_candidates:silence, frozen_upper_frame_candidates:frozen, frame_times:samples.report.times,
      scope:'Decoded export and sampled framing. Speech alignment, story, intentional silence and motion still require review.' },
    images:samples.images, paths:samples.paths
  };
}
