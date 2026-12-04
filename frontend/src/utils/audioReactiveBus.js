/**
 * VOICEGUARD — Global Audio-Reactive Bus
 *
 * Bridges any playing HTMLAudioElement / Web Audio AnalyserNode in the app
 * (useAudio hook OR direct <audio> elements in feature pages) to
 * AudioWaveBackground without recreating MediaElementSourceNodes.
 */

let currentAnalyser = null;
let currentSourceEl = null;
const listeners = new Set();

function notifyListeners() {
  for (const listener of listeners) {
    try {
      listener(currentAnalyser, currentSourceEl);
    } catch {
      // Ignore isolated subscriber errors
    }
  }
}

export function publishActiveAnalyser(analyser, sourceEl = null) {
  if (!analyser) return;
  if (currentAnalyser === analyser && currentSourceEl === sourceEl) return;
  currentAnalyser = analyser;
  currentSourceEl = sourceEl || null;
  notifyListeners();
}

export function clearActiveAnalyser(sourceEl = null) {
  if (!currentAnalyser) return;
  if (sourceEl && currentSourceEl && currentSourceEl !== sourceEl) return;
  currentAnalyser = null;
  currentSourceEl = null;
  notifyListeners();
}

export function getActiveAnalyser() {
  return currentAnalyser;
}

export function subscribeActiveAnalyser(listener) {
  if (typeof listener !== 'function') return () => {};
  listeners.add(listener);
  listener(currentAnalyser, currentSourceEl);
  return () => {
    listeners.delete(listener);
  };
}
