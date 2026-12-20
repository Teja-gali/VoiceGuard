// Only an opaque key goes in history. Never persist the audio itself.
let pending;
export function stageClip(file, userId) {
  clearTimeout(pending?.timer);
  const key = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  pending = { key, userId, file, timer: setTimeout(() => { pending = null; }, 60000) };
  return key;
}

export function takeClip(key, userId) {
  if (!key || pending?.key !== key) return null;
  const clip = pending;
  pending = null;
  clearTimeout(clip.timer);
  return clip.userId === userId ? clip.file : null;
}
