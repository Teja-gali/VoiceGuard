/**
 * Factual, conservative explanation builder grounded strictly in real backend
 * predictions, raw scores, window boundaries, and measured signal acoustics.
 * Never fabricates vocoder artifacts or converts raw scores into percentages.
 */

export function estimateFundamentalFrequencyHz(channelData, sampleRate) {
  if (!channelData || !channelData.length || !sampleRate) return null;
  // Analyze up to 1 second from the middle/active slice for efficiency
  const sliceLen = Math.min(channelData.length, Math.floor(sampleRate * 0.5));
  const offset = Math.max(0, Math.floor((channelData.length - sliceLen) / 2));
  const slice = channelData.subarray(offset, offset + sliceLen);

  let energy = 0;
  for (let i = 0; i < slice.length; i++) {
    energy += slice[i] * slice[i];
  }
  const rms = Math.sqrt(energy / Math.max(1, slice.length));
  if (rms < 0.01) return null; // Too quiet for reliable F0 periodicity estimate

  const minLag = Math.max(1, Math.floor(sampleRate / 450));
  const maxLag = Math.min(Math.floor(slice.length / 2), Math.floor(sampleRate / 65));
  if (maxLag <= minLag) return null;

  let bestLag = -1;
  let bestCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let cross = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < slice.length - lag; i += 2) {
      const a = slice[i];
      const b = slice[i + lag];
      cross += a * b;
      normA += a * a;
      normB += b * b;
    }
    const denom = Math.sqrt(normA * normB);
    const corr = denom > 1e-8 ? cross / denom : 0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  // Only report pitch when periodicity correlation is genuinely strong
  if (bestLag > 0 && bestCorr >= 0.45) {
    return Number((sampleRate / bestLag).toFixed(1));
  }
  return null;
}

export function measureDecodedAcousticStats(audioBuffer) {
  if (!audioBuffer || typeof audioBuffer.getChannelData !== 'function') {
    return null;
  }
  const data = audioBuffer.getChannelData(0);
  const n = data.length;
  if (!n) return null;

  let peak = 0;
  let sumSq = 0;
  let zeroCrossings = 0;

  for (let i = 0; i < n; i++) {
    const sample = data[i];
    const abs = Math.abs(sample);
    if (abs > peak) peak = abs;
    sumSq += sample * sample;
    if (i > 0 && ((data[i - 1] >= 0 && sample < 0) || (data[i - 1] < 0 && sample >= 0))) {
      zeroCrossings += 1;
    }
  }

  const rms = Math.sqrt(sumSq / n);
  const durationSec = audioBuffer.duration || n / (audioBuffer.sampleRate || 16000);
  const zcrPerSec = durationSec > 0 ? zeroCrossings / durationSec : 0;
  const f0Hz = estimateFundamentalFrequencyHz(data, audioBuffer.sampleRate);

  return {
    duration_sec: Number(durationSec.toFixed(3)),
    sample_rate_hz: audioBuffer.sampleRate,
    channels: audioBuffer.numberOfChannels,
    peak_amplitude: Number(peak.toFixed(4)),
    rms_energy: Number(rms.toFixed(4)),
    zero_crossing_rate_hz: Number(zcrPerSec.toFixed(1)),
    estimated_f0_hz: f0Hz,
  };
}

export function computeRuleBasedDetectionRisk(analysis) {
  if (!analysis || !analysis.result) {
    return {
      level: 'inconclusive',
      label: 'Inconclusive (No Model Result)',
      basis: 'Rule-based placeholder: model prediction is unavailable.',
    };
  }
  if (analysis.rule_based_risk && analysis.rule_based_risk.label) {
    return analysis.rule_based_risk;
  }
  const isSpoof = analysis.result === 'spoof';
  return {
    level: isSpoof ? 'high' : 'low',
    label: isSpoof ? 'High Risk — Rule-Based Flag' : 'Low Apparent Risk — Rule-Based',
    basis:
      'Rule-based assessment mapped directly from AASIST uncalibrated output (spoof -> High Risk, genuine -> Low Apparent Risk), not a calibrated probability of fraud.',
  };
}

export function buildWhyThisResult({
  mode = 'detection',
  detection = null,
  speaker = null,
  combined = null,
  acoustics = null,
} = {}) {
  const bullets = [];

  if (mode === 'combined' && combined) {
    if (Array.isArray(combined.why_this_result) && combined.why_this_result.length > 0) {
      bullets.push(...combined.why_this_result);
    } else {
      const refA = combined.reference_authenticity;
      const suspA = combined.suspected_authenticity;
      const spk = combined.speaker_verification;
      bullets.push(
        `Reference recording scored bonafide logit ${refA.raw_score.toFixed(4)} vs spoof logit ${refA.spoof_logit.toFixed(4)} (AASIST prediction: '${refA.result}').`
      );
      bullets.push(
        `Suspected recording scored bonafide logit ${suspA.raw_score.toFixed(4)} vs spoof logit ${suspA.spoof_logit.toFixed(4)} (AASIST prediction: '${suspA.result}').`
      );
      bullets.push(
        `ECAPA-TDNN cosine similarity is ${spk.cosine_similarity.toFixed(4)} against threshold ${spk.threshold.toFixed(2)} (prediction: '${spk.result}').`
      );
      if (!combined.reference_reliable) {
        bullets.push(
          'Because AASIST classified the reference audio as spoofed, the speaker identity conclusion is withheld.'
        );
      }
    }
  } else if (mode === 'speaker_verification' && speaker) {
    if (Array.isArray(speaker.why_this_result) && speaker.why_this_result.length > 0) {
      bullets.push(...speaker.why_this_result);
    } else {
      bullets.push(
        `ECAPA-TDNN compared 192-dimensional embeddings and produced raw cosine similarity ${speaker.cosine_similarity.toFixed(4)} against decision threshold ${speaker.threshold.toFixed(2)}.`
      );
      bullets.push(
        'Speaker verification measures vocal similarity only; it does not evaluate whether either recording is AI-synthesized.'
      );
    }
  } else if (detection) {
    if (Array.isArray(detection.why_this_result) && detection.why_this_result.length > 0) {
      bullets.push(...detection.why_this_result);
    } else {
      const meta = detection.audio_metadata || {};
      bullets.push(
        `AASIST produced unnormalized bonafide logit ${detection.raw_score.toFixed(4)} vs spoof logit ${detection.spoof_logit.toFixed(4)} (margin ${detection.logit_margin.toFixed(4)}), predicting '${detection.result}'.`
      );
      if (meta.was_trimmed) {
        bullets.push(
          `Recording duration (${meta.duration_sec?.toFixed(2)}s) exceeded AASIST's 64,600-sample (~4.04s) input window, so only the first ~4.04s segment was scored.`
        );
      } else if (meta.was_padded) {
        bullets.push(
          `Recording (${meta.duration_sec?.toFixed(2)}s) was shorter than 64,600 samples and was padded cleanly to fill AASIST's 4.04s window.`
        );
      }
      bullets.push(
        'Raw logits are uncalibrated ASVspoof2019-LA outputs rather than a probability of human speech or fraud.'
      );
    }
  }

  if (acoustics) {
    const f0Text =
      acoustics.estimated_f0_hz !== null
        ? `estimated fundamental frequency ~${acoustics.estimated_f0_hz} Hz`
        : 'fundamental frequency inconclusive/unavailable';
    bullets.push(
      `Browser-measured signal properties: RMS energy ${acoustics.rms_energy}, peak amplitude ${acoustics.peak_amplitude}, ZCR ${acoustics.zero_crossing_rate_hz} Hz, ${f0Text}. (Signal measurements describe waveform properties only and do not drive AASIST predictions.)`
    );
  }

  return bullets;
}
