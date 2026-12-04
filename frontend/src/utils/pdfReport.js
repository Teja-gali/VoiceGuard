import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

/**
 * Format Date into VoiceGuard_Report_YYYY-MM-DD_HH-mm-ss.pdf
 */
export function buildPdfFilename(dateObj = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const y = dateObj.getFullYear();
  const m = pad(dateObj.getMonth() + 1);
  const d = pad(dateObj.getDate());
  const hh = pad(dateObj.getHours());
  const mm = pad(dateObj.getMinutes());
  const ss = pad(dateObj.getSeconds());
  return `VoiceGuard_Report_${y}-${m}-${d}_${hh}-${mm}-${ss}.pdf`;
}

export function formatTimestampWithTimezone(isoOrDate) {
  const dt = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(dt.getTime())) {
    return { localText: 'Unavailable', utcText: 'Unavailable', timezone: 'Local' };
  }
  let tz = 'Local';
  try {
    tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Local';
  } catch {
    tz = 'Local';
  }
  const localText = dt.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  });
  return {
    localText,
    utcText: dt.toISOString(),
    timezone: tz,
  };
}

/**
 * Compact bounded snapshot arrays (safe for JSONB without storing raw audio).
 */
export function buildCompactVisualizationSnapshot({
  primaryWave = null,
  primarySpec = null,
  primaryAcoustics = null,
  audio1Wave = null,
  audio1Spec = null,
  audio2Wave = null,
  audio2Spec = null,
} = {}) {
  const downsampleWave = (arr, targetLen = 96) => {
    if (!Array.isArray(arr) || !arr.length) return [];
    const stride = Math.max(1, Math.floor(arr.length / targetLen));
    const out = [];
    for (let i = 0; i < arr.length && out.length < targetLen; i += stride) {
      const pt = arr[i];
      const v = typeof pt === 'number' ? pt : pt?.amplitude ?? 0;
      out.push(Number(Math.max(-1, Math.min(1, v)).toFixed(3)));
    }
    return out;
  };

  const downsampleSpec = (spec, maxCols = 40, maxRows = 32) => {
    if (!spec || !Array.isArray(spec.slices) || !spec.slices.length) return null;
    const rawSlices = spec.slices;
    const rawBands = spec.bands || rawSlices[0]?.length || 0;
    if (!rawBands) return null;

    const colStep = Math.max(1, Math.floor(rawSlices.length / maxCols));
    const rowStep = Math.max(1, Math.floor(rawBands / maxRows));
    const slices = [];
    for (let c = 0; c < rawSlices.length && slices.length < maxCols; c += colStep) {
      const col = [];
      for (let r = 0; r < rawBands && col.length < maxRows; r += rowStep) {
        col.push(Math.max(0, Math.min(255, Math.round(rawSlices[c][r] || 0))));
      }
      slices.push(col);
    }
    return {
      slices,
      bands: slices[0]?.length || maxRows,
      maxFreq: spec.maxFreq || 8000,
      durationSec: spec.durationSec || 0,
    };
  };

  const snap = {};
  if (primaryWave || primarySpec || primaryAcoustics) {
    const slot = {};
    if (primaryWave) slot.waveform = downsampleWave(primaryWave);
    if (primarySpec) slot.spectrogram = downsampleSpec(primarySpec);
    if (primaryAcoustics) slot.acoustics = primaryAcoustics;
    if (Object.keys(slot).length) snap.primary = slot;
  }
  if (audio1Wave || audio1Spec) {
    const slot = {};
    if (audio1Wave) slot.waveform = downsampleWave(audio1Wave);
    if (audio1Spec) slot.spectrogram = downsampleSpec(audio1Spec);
    if (Object.keys(slot).length) snap.audio1 = slot;
  }
  if (audio2Wave || audio2Spec) {
    const slot = {};
    if (audio2Wave) slot.waveform = downsampleWave(audio2Wave);
    if (audio2Spec) slot.spectrogram = downsampleSpec(audio2Spec);
    if (Object.keys(slot).length) snap.audio2 = slot;
  }
  return Object.keys(snap).length ? snap : null;
}

/**
 * Render an actual waveform PNG data URL with axis labels & units for PDF embedding.
 */
export function renderWaveformSnapshotDataUrl(
  waveformItems,
  { isAuthenticated = false, durationSec = null } = {}
) {
  if (!waveformItems || !waveformItems.length || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 760;
  canvas.height = 186;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const padLeft = 46;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = canvas.width - padLeft - padRight;
  const plotH = canvas.height - padTop - padBottom;
  const midY = padTop + plotH / 2;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Grid & axes
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(padLeft, midY);
  ctx.lineTo(padLeft + plotW, midY);
  ctx.moveTo(padLeft, padTop);
  ctx.lineTo(padLeft, padTop + plotH);
  ctx.stroke();

  // Waveform amplitude bars
  const accent = isAuthenticated ? '#F97316' : '#10B981';
  const step = plotW / waveformItems.length;
  ctx.fillStyle = accent;

  for (let i = 0; i < waveformItems.length; i++) {
    const pt = waveformItems[i];
    const amp = typeof pt === 'number' ? Math.abs(pt) : Math.abs(pt?.amplitude ?? 0);
    const barH = Math.max(3, Math.min(1, amp) * (plotH - 8));
    ctx.fillRect(padLeft + i * step, midY - barH / 2, Math.max(2, step * 0.72), barH);
  }

  // Axis labels & legend
  ctx.fillStyle = 'rgba(226,232,240,0.85)';
  ctx.font = '11px sans-serif';
  ctx.fillText('+1.0', 6, padTop + 10);
  ctx.fillText(' 0.0', 6, midY + 4);
  ctx.fillText('-1.0', 6, padTop + plotH);

  ctx.fillText('0.0s', padLeft, canvas.height - 8);
  const endLabel =
    typeof durationSec === 'number' && durationSec > 0 ? `${durationSec.toFixed(2)}s` : 'End';
  ctx.fillText(`Time (${endLabel})`, padLeft + plotW - 95, canvas.height - 8);
  ctx.fillStyle = accent;
  ctx.fillRect(padLeft + 110, canvas.height - 16, 12, 8);
  ctx.fillStyle = 'rgba(226,232,240,0.85)';
  ctx.fillText('Normalized Peak Envelope', padLeft + 127, canvas.height - 8);

  return canvas.toDataURL('image/png');
}

/**
 * Render an actual STFT spectrogram PNG data URL with frequency/time axes & legend.
 */
export function renderSpectrogramSnapshotDataUrl(
  spectrogramData,
  { isAuthenticated = false } = {}
) {
  if (
    !spectrogramData ||
    !Array.isArray(spectrogramData.slices) ||
    !spectrogramData.slices.length ||
    typeof document === 'undefined'
  ) {
    return null;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 760;
  canvas.height = 196;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const padLeft = 52;
  const padRight = 56;
  const padTop = 12;
  const padBottom = 26;
  const plotW = canvas.width - padLeft - padRight;
  const plotH = canvas.height - padTop - padBottom;

  ctx.fillStyle = '#090d14';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const { slices, bands } = spectrogramData;
  const colW = plotW / slices.length;
  const rowH = plotH / bands;

  for (let x = 0; x < slices.length; x++) {
    const slice = slices[x];
    for (let y = 0; y < bands; y++) {
      const v = (slice[y] || 0) / 255;
      let r;
      let g;
      let b;
      if (isAuthenticated) {
        r = Math.floor(Math.min(255, 25 + v * 230));
        g = Math.floor(Math.max(0, v * 165 - 12));
        b = Math.floor(Math.max(0, 40 - v * 25));
      } else {
        r = Math.floor(v > 0.7 ? (v - 0.7) * 3.2 * 180 : 8);
        g = Math.floor(Math.min(255, 20 + v * 235));
        b = Math.floor(Math.min(220, 35 + v * 140));
      }
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      const posY = padTop + plotH - (y + 1) * rowH;
      ctx.fillRect(padLeft + x * colW, posY, Math.ceil(colW) + 0.5, Math.ceil(rowH) + 0.5);
    }
  }

  // Axis & legend colorbar
  const maxKhz = Math.round((spectrogramData.maxFreq || 8000) / 1000);
  ctx.fillStyle = 'rgba(226,232,240,0.85)';
  ctx.font = '11px sans-serif';
  ctx.fillText(`${maxKhz} kHz`, 4, padTop + 10);
  ctx.fillText(`${Math.round(maxKhz / 2)} kHz`, 4, padTop + plotH / 2 + 4);
  ctx.fillText('0 Hz', 12, padTop + plotH);

  ctx.fillText('Time ->', padLeft + plotW / 2 - 20, canvas.height - 8);
  const legX = padLeft + plotW + 10;
  for (let iy = 0; iy < plotH; iy += 2) {
    const v = 1 - iy / plotH;
    ctx.fillStyle = isAuthenticated
      ? `rgb(${Math.floor(25 + v * 230)},${Math.floor(Math.max(0, v * 165 - 12))},${Math.floor(Math.max(0, 40 - v * 25))})`
      : `rgb(${Math.floor(v > 0.7 ? (v - 0.7) * 3.2 * 180 : 8)},${Math.floor(20 + v * 235)},${Math.floor(35 + v * 140)})`;
    ctx.fillRect(legX, padTop + iy, 10, 2);
  }
  ctx.fillStyle = 'rgba(226,232,240,0.85)';
  ctx.fillText('High', legX + 14, padTop + 10);
  ctx.fillText('Low', legX + 14, padTop + plotH);

  return canvas.toDataURL('image/png');
}

function _ensureSpace(doc, y, neededMm = 35) {
  if (y + neededMm > 272) {
    doc.addPage();
    return 20;
  }
  return y;
}

/**
 * Build a multi-section print-friendly A4 VoiceGuard PDF report.
 *
 * Supported reportInput.type: 'detection' | 'comparison' | 'combined' | 'history'
 */
export function buildVoiceGuardPdfDocument(
  reportInput,
  { isAuthenticated = false, userName = 'Guest' } = {}
) {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const accentRgb = isAuthenticated ? [234, 88, 12] : [5, 150, 105];
  const accentSoftRgb = isAuthenticated ? [255, 241, 224] : [236, 253, 245];
  const darkText = [15, 23, 42];
  const mutedText = [71, 85, 105];

  const reportId =
    reportInput?.reportId ||
    `VG-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const analyzedAt = formatTimestampWithTimezone(reportInput?.analyzedAt || new Date());
  const generatedAt = formatTimestampWithTimezone(new Date());

  const titleByType = {
    detection: 'Quick Voice Analysis Report',
    speaker_verification: 'Audio Comparison Report',
    comparison: 'Audio Comparison Report',
    combined: 'Combined Audio Comparison Report',
    history: 'Saved VoiceGuard Analysis Report',
  };
  const reportTitle = reportInput?.reportTitle || titleByType[reportInput?.type] || 'VoiceGuard Audio Analysis Report';

  // Header Banner
  doc.setFillColor(...accentRgb);
  doc.rect(0, 0, 210, 30, 'F');
  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.text('VOICEGUARD', 14, 13);
  doc.setFontSize(11);
  doc.setFont('helvetica', 'normal');
  doc.text(reportTitle, 14, 21);
  doc.setFontSize(8.5);
  doc.text(`Theme Profile: ${isAuthenticated ? 'Authenticated Account' : 'Guest Access'}`, 14, 26.5);
  doc.text(`Report ID: ${reportId}`, 196, 13, { align: 'right' });
  doc.text(`User: ${userName || 'Guest'}`, 196, 20, { align: 'right' });

  let y = 37;

  // Report & Timestamp Metadata Table
  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: accentRgb, textColor: 255, fontStyle: 'bold', fontSize: 9 },
    bodyStyles: { fontSize: 8.5, textColor: darkText },
    head: [['Report Metadata', 'Value']],
    body: [
      ['Prepared For', userName || 'Guest'],
      ['Analysis Category', String(reportInput?.analysisCategory || reportInput?.type || 'detection').replace(/_/g, ' ').toUpperCase()],
      ['Analysis Date & Time (Local)', `${analyzedAt.localText} (${analyzedAt.timezone})`],
      ['Authoritative Analysis UTC', analyzedAt.utcText],
      ['PDF Generated At', `${generatedAt.localText} / ${generatedAt.utcText}`],
    ],
    margin: { left: 14, right: 14 },
  });
  y = doc.lastAutoTable.finalY + 7;

  // Audio Information Section
  const audioRows = Array.isArray(reportInput?.audioRows) ? reportInput.audioRows : [];
  if (audioRows.length > 0) {
    y = _ensureSpace(doc, y, 36);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...darkText);
    doc.text('Audio File & Preprocessing Information', 14, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      theme: 'striped',
      headStyles: { fillColor: accentRgb, textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8, textColor: darkText },
      head: [['Role', 'Filename', 'Format', 'Total Duration', 'Sample Rate', 'Channels', 'Analyzed Window', 'Size']],
      body: audioRows.map((r) => [
        r.role || 'Target',
        r.filename || 'Uploaded Audio',
        (r.format || 'N/A').toUpperCase(),
        r.duration || 'N/A',
        r.sampleRate || '16000 Hz',
        r.channels || 'Mono',
        r.analyzedWindow || 'N/A',
        r.fileSize || 'N/A',
      ]),
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // Analysis Results & Raw Scores Section
  const resultRows = Array.isArray(reportInput?.resultRows) ? reportInput.resultRows : [];
  y = _ensureSpace(doc, y, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...darkText);
  doc.text('Model Predictions, Rule-Based Assessment & Raw Scores', 14, y);
  y += 3;

  autoTable(doc, {
    startY: y,
    theme: 'grid',
    headStyles: { fillColor: accentRgb, textColor: 255, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5, textColor: darkText },
    head: [['Metric / Component', 'Observed Output']],
    body: resultRows.length > 0 ? resultRows : [['Status', 'No structured model output provided']],
    margin: { left: 14, right: 14 },
  });
  y = doc.lastAutoTable.finalY + 7;

  // Window-Level Model Scores Table (if available)
  const windowRows = Array.isArray(reportInput?.windowRows) ? reportInput.windowRows : [];
  if (windowRows.length > 0) {
    y = _ensureSpace(doc, y, 36);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...darkText);
    doc.text('Window-Level Model Findings (~4.04s AASIST Windows)', 14, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      theme: 'striped',
      headStyles: { fillColor: accentRgb, textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8, textColor: darkText },
      head: [['Window', 'Time Range', 'Prediction', 'Bonafide Logit', 'Spoof Logit', 'Margin']],
      body: windowRows,
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // "Why this result?" Explanation Box
  const explanationLines = Array.isArray(reportInput?.whyBullets)
    ? reportInput.whyBullets
    : reportInput?.explanationText
    ? [reportInput.explanationText]
    : [];
  if (explanationLines.length > 0) {
    y = _ensureSpace(doc, y, 36);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...darkText);
    doc.text('Why this result?', 14, y);
    y += 5;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(...mutedText);
    for (const line of explanationLines) {
      const wrapped = doc.splitTextToSize(`• ${line}`, 178);
      y = _ensureSpace(doc, y, wrapped.length * 4.5 + 3);
      doc.text(wrapped, 16, y);
      y += wrapped.length * 4.3 + 1.5;
    }
    y += 3;
  }

  // Acoustic Measurements Table (measured properties strictly separate from AI)
  const acousticRows = Array.isArray(reportInput?.acousticRows) ? reportInput.acousticRows : [];
  if (acousticRows.length > 0) {
    y = _ensureSpace(doc, y, 35);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...darkText);
    doc.text('Measured Pitch & Acoustic Properties (Non-Neural Signal Metrics)', 14, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      theme: 'striped',
      headStyles: { fillColor: accentRgb, textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8.5, textColor: darkText },
      head: [['Acoustic Property', 'Measured Value']],
      body: acousticRows,
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // Pre-Inference Audio Quality & Warnings Table
  const qualityRows = Array.isArray(reportInput?.qualityRows) ? reportInput.qualityRows : [];
  if (qualityRows.length > 0) {
    y = _ensureSpace(doc, y, 35);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...darkText);
    doc.text('Pre-Inference Audio Quality & Reliability Warnings', 14, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      theme: 'striped',
      headStyles: { fillColor: accentRgb, textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8, textColor: darkText },
      head: [['Quality Metric / Warning', 'Observation']],
      body: qualityRows,
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // Visual Analysis Section (Single or Dual Waveform & Spectrograms OR Honest Legacy Notice)
  const waveformImg = reportInput?.waveformImageDataUrl || null;
  const spectrogramImg = reportInput?.spectrogramImageDataUrl || null;
  const secondaryWaveformImg = reportInput?.secondaryWaveformImageDataUrl || null;
  const secondarySpectrogramImg = reportInput?.secondarySpectrogramImageDataUrl || null;
  const primaryVisualLabel = reportInput?.primaryVisualLabel || 'Recording';
  const secondaryVisualLabel = reportInput?.secondaryVisualLabel || 'Comparison / Target Recording';

  y = _ensureSpace(doc, y, 36);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(...darkText);
  doc.text('Visual Audio Inspection (Waveform & Spectrogram)', 14, y);
  y += 5;

  if (waveformImg || spectrogramImg || secondaryWaveformImg || secondarySpectrogramImg) {
    if (waveformImg) {
      y = _ensureSpace(doc, y, 44);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...mutedText);
      doc.text(`${primaryVisualLabel} — Time-Domain Waveform:`, 14, y);
      y += 2;
      doc.addImage(waveformImg, 'PNG', 14, y, 182, 36);
      y += 40;
    }
    if (spectrogramImg) {
      y = _ensureSpace(doc, y, 46);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...mutedText);
      doc.text(`${primaryVisualLabel} — 2D STFT Spectrogram:`, 14, y);
      y += 2;
      doc.addImage(spectrogramImg, 'PNG', 14, y, 182, 38);
      y += 42;
    }
    if (secondaryWaveformImg) {
      y = _ensureSpace(doc, y, 44);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...mutedText);
      doc.text(`${secondaryVisualLabel} — Time-Domain Waveform:`, 14, y);
      y += 2;
      doc.addImage(secondaryWaveformImg, 'PNG', 14, y, 182, 36);
      y += 40;
    }
    if (secondarySpectrogramImg) {
      y = _ensureSpace(doc, y, 46);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(...mutedText);
      doc.text(`${secondaryVisualLabel} — 2D STFT Spectrogram:`, 14, y);
      y += 2;
      doc.addImage(secondarySpectrogramImg, 'PNG', 14, y, 182, 38);
      y += 42;
    }
  } else {
    doc.setFillColor(...accentSoftRgb);
    doc.roundedRect(14, y, 182, 16, 2, 2, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...darkText);
    const unavailableMsg =
      reportInput?.visualizationUnavailableReason ||
      'Visualizations unavailable: no stored waveform/spectrogram snapshot exists for this legacy record.';
    const wrapped = doc.splitTextToSize(unavailableMsg, 174);
    doc.text(wrapped, 18, y + 6);
    y += 22;
  }

  // Technical Model Details & Limitations
  const techRows = Array.isArray(reportInput?.technicalRows) ? reportInput.technicalRows : [];
  if (techRows.length > 0) {
    y = _ensureSpace(doc, y, 40);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(...darkText);
    doc.text('Technical Details & Limitations', 14, y);
    y += 3;

    autoTable(doc, {
      startY: y,
      theme: 'grid',
      headStyles: { fillColor: accentRgb, textColor: 255, fontSize: 8.5 },
      bodyStyles: { fontSize: 8, textColor: darkText },
      head: [['Parameter', 'Detail']],
      body: techRows,
      margin: { left: 14, right: 14 },
    });
    y = doc.lastAutoTable.finalY + 7;
  }

  // Disclaimer Box
  y = _ensureSpace(doc, y, 26);
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(...accentRgb);
  doc.roundedRect(14, y, 182, 20, 2, 2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(...darkText);
  doc.text('Important Research & Forensic Disclaimer', 18, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...mutedText);
  const disclaimer =
    'Model outputs are uncalibrated predictions intended for research and assistive verification only. ' +
    'They do not constitute definitive legal, forensic, or identity proof and degrade outside training conditions.';
  doc.text(doc.splitTextToSize(disclaimer, 174), 18, y + 11.5);

  // Page numbers & consistent footer across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(14, 285, 196, 285);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`VoiceGuard AI Audio Analysis Report · ID: ${reportId}`, 14, 290);
    doc.text(`Page ${p} of ${totalPages}`, 196, 290, { align: 'right' });
  }

  const filename = buildPdfFilename();
  const blob = doc.output('blob');
  return { doc, filename, blob, reportId };
}

/**
 * Render images dynamically from a stored bounded visualization_snapshot payload.
 */
export function resolveImagesFromVisualizationSnapshot(visSnap, { isAuthenticated = true } = {}) {
  if (!visSnap || typeof visSnap !== 'object') {
    return {
      waveformImageDataUrl: null,
      spectrogramImageDataUrl: null,
      secondaryWaveformImageDataUrl: null,
      secondarySpectrogramImageDataUrl: null,
    };
  }

  const primary = visSnap.primary || visSnap.audio1 || null;
  const secondary = visSnap.audio2 || null;

  return {
    waveformImageDataUrl: primary?.waveform
      ? renderWaveformSnapshotDataUrl(primary.waveform, { isAuthenticated })
      : null,
    spectrogramImageDataUrl: primary?.spectrogram
      ? renderSpectrogramSnapshotDataUrl(primary.spectrogram, { isAuthenticated })
      : null,
    secondaryWaveformImageDataUrl: secondary?.waveform
      ? renderWaveformSnapshotDataUrl(secondary.waveform, { isAuthenticated })
      : null,
    secondarySpectrogramImageDataUrl: secondary?.spectrogram
      ? renderSpectrogramSnapshotDataUrl(secondary.spectrogram, { isAuthenticated })
      : null,
  };
}

/**
 * Reconstruct and download/open/share a PDF from a persisted `reports` snapshot row.
 */
export async function exportSavedReportPdf(
  reportRow,
  { isAuthenticated = true, userName = 'User', mode = 'download' } = {}
) {
  const snap = reportRow?.snapshot_payload || {};
  const visImages = resolveImagesFromVisualizationSnapshot(snap.visualization_snapshot, {
    isAuthenticated,
  });

  const hydratedInput = {
    ...snap,
    reportId: reportRow.report_code || snap.reportId || String(reportRow.id),
    reportTitle: reportRow.title || snap.reportTitle,
    ...visImages,
  };

  const { filename, blob, reportId } = buildVoiceGuardPdfDocument(hydratedInput, {
    isAuthenticated,
    userName,
  });

  if (mode === 'open') {
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    return { filename, reportId };
  }

  if (
    mode === 'share' &&
    typeof navigator !== 'undefined' &&
    typeof File !== 'undefined' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const pdfFile = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare({ files: [pdfFile] })) {
        await navigator.share({
          files: [pdfFile],
          title: reportRow.title || 'VoiceGuard Report',
        });
        return { filename, reportId };
      }
    } catch (err) {
      if (err?.name === 'AbortError') return { filename, reportId };
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename, reportId };
}

/**
 * Cross-platform PDF download supporting Windows, Android, and iPhone Safari.
 */
export async function downloadVoiceGuardPdf(
  reportInput,
  { isAuthenticated = false, userName = 'Guest', shareOnMobile = false } = {}
) {
  const { filename, blob, reportId } = buildVoiceGuardPdfDocument(reportInput, {
    isAuthenticated,
    userName,
  });

  if (
    shareOnMobile &&
    typeof navigator !== 'undefined' &&
    typeof File !== 'undefined' &&
    typeof navigator.canShare === 'function'
  ) {
    try {
      const pdfFile = new File([blob], filename, { type: 'application/pdf' });
      if (navigator.canShare({ files: [pdfFile] })) {
        await navigator.share({
          files: [pdfFile],
          title: 'VoiceGuard Audio Analysis Report',
        });
        return { filename, reportId, blob };
      }
    } catch (err) {
      if (err?.name === 'AbortError') return { filename, reportId, blob };
    }
  }

  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { filename, reportId, blob };
}

export function buildAudioQualityPdfRows(quality, roleLabel = '') {
  if (!quality || typeof quality !== 'object') return [];
  const prefix = roleLabel ? `${roleLabel} · ` : '';
  const rows = [
    [`${prefix}Overall Signal Quality`, String(quality.overall_quality || 'N/A').toUpperCase()],
    [
      `${prefix}Active Speech`,
      quality.active_speech_sec != null
        ? `${Number(quality.active_speech_sec).toFixed(2)}s (${Math.round((quality.speech_activity_ratio || 0) * 100)}% activity)`
        : 'N/A',
    ],
    [
      `${prefix}Energy & Clipping`,
      `RMS ${quality.rms_dbfs ?? 'N/A'} dBFS · Clipping ${((quality.clipping_ratio || 0) * 100).toFixed(2)}%`,
    ],
    [
      `${prefix}Estimated SNR`,
      quality.estimated_snr_db != null ? `~${Number(quality.estimated_snr_db).toFixed(1)} dB` : 'Continuous / N/A',
    ],
  ];
  const warns = Array.isArray(quality.warnings) ? quality.warnings.filter((w) => w.severity !== 'info') : [];
  warns.forEach((w) => {
    rows.push([`${prefix}Warning (${w.code})`, w.message]);
  });
  return rows;
}

/**
 * Convert a persisted Supabase `analysis_history` row into the structured
 * input required by `downloadVoiceGuardPdf` (rendering stored snapshot charts if present,
 * never fabricating waveforms for legacy records).
 */
export function buildHistoryPdfReportInput(record, { isAuthenticated = true } = {}) {
  if (!record) return {};
  const meta = record.audio_metadata || {};
  const scores = record.raw_scores || {};
  const details = record.detailed_result || {};
  const acoustics = details.measured_acoustics || null;

  const audioRows = [];
  if (meta.audio1 || meta.audio2 || meta.file1 || meta.reference) {
    const f1 = meta.audio1 || meta.file1 || meta.reference || {};
    const f2 = meta.audio2 || meta.file2 || meta.suspected || {};
    const isCombined = record.analysis_type === 'combined';
    const buildMetaRow = (role, m) => ({
      role,
      filename: m.filename || 'Audio file',
      format: m.source_format || m.format || 'N/A',
      duration:
        (m.total_duration_sec ?? m.duration_sec ?? m.duration_seconds) != null
          ? `${Number(m.total_duration_sec ?? m.duration_sec ?? m.duration_seconds).toFixed(2)}s`
          : 'N/A',
      sampleRate:
        m.original_sample_rate || m.sample_rate_hz
          ? `${m.original_sample_rate || m.sample_rate_hz} Hz -> ${m.processed_sample_rate || 16000} Hz`
          : '16000 Hz',
      channels:
        (m.original_channels ?? m.channels) === 2 ? 'Stereo -> Mono' : 'Mono',
      analyzedWindow:
        m.aasist_analyzed_duration_sec != null
          ? `${Number(m.aasist_analyzed_duration_sec).toFixed(2)}s (${Math.round((m.coverage_ratio ?? 1) * 100)}% · ${m.window_count || 1} win)`
          : isCombined
          ? '~4.04s (AASIST) / Full (ECAPA)'
          : 'Full duration (ECAPA)',
      fileSize:
        m.file_size_bytes != null ? `${Math.round(m.file_size_bytes / 1024)} KB` : 'N/A',
    });
    audioRows.push(buildMetaRow(isCombined ? 'Audio 1 (Reference)' : 'Audio 1', f1));
    audioRows.push(buildMetaRow(isCombined ? 'Audio 2 (Comparison)' : 'Audio 2', f2));
  } else {
    const covPct = meta.coverage_ratio != null ? `${Math.round(meta.coverage_ratio * 100)}%` : null;
    audioRows.push({
      role: 'Target',
      filename: meta.filename || 'Saved Audio Record',
      format: meta.source_format || meta.format || 'N/A',
      duration:
        (meta.duration_sec ?? meta.duration_seconds) != null
          ? `${Number(meta.duration_sec ?? meta.duration_seconds).toFixed(2)}s`
          : 'N/A',
      sampleRate:
        meta.original_sample_rate || meta.sample_rate_hz
          ? `${meta.original_sample_rate || meta.sample_rate_hz} Hz -> ${meta.processed_sample_rate || 16000} Hz`
          : '16000 Hz',
      channels: (meta.original_channels ?? meta.channels) === 2 ? 'Stereo -> Mono' : 'Mono',
      analyzedWindow:
        (meta.analyzed_duration_sec ?? meta.aasist_analyzed_duration_sec ?? meta.analyzed_window_sec) != null
          ? `${Number(meta.analyzed_duration_sec ?? meta.aasist_analyzed_duration_sec ?? meta.analyzed_window_sec).toFixed(2)}s${covPct ? ` (${covPct} · ${meta.window_count || 1} win)` : ''}`
          : 'Up to ~4.04s',
      fileSize: meta.file_size_bytes ? `${Math.round(meta.file_size_bytes / 1024)} KB` : 'N/A',
    });
  }

  const resultRows = [
    ['Saved Record ID', String(record.id || 'N/A')],
    ['Analysis Title', String(record.title || record.analysis_type || 'Saved Analysis')],
    ['Analysis Category', String(record.analysis_category || record.analysis_type || 'N/A').replace(/_/g, ' ').toUpperCase()],
    ['Authoritative Result', String(record.analysis_result || 'N/A').toUpperCase()],
  ];
  if (record.risk_assessment) {
    resultRows.push([
      'Rule-Based Risk Tier',
      `${String(record.risk_assessment).toUpperCase()}${details.is_inconclusive ? ' (Inconclusive / Quality Caution)' : ''}`,
    ]);
  }
  const bonafide = scores.raw_score ?? scores.bonafide_logit;
  if (bonafide != null) resultRows.push(['AASIST Bonafide Logit', Number(bonafide).toFixed(4)]);
  if (scores.spoof_logit != null) resultRows.push(['AASIST Spoof Logit', Number(scores.spoof_logit).toFixed(4)]);
  const cos = scores.cosine_similarity ?? scores.similarity_score;
  if (cos != null) {
    resultRows.push([
      'ECAPA Cosine Similarity',
      `${Number(cos).toFixed(4)} (threshold ${scores.threshold != null ? Number(scores.threshold).toFixed(2) : '0.25'})`,
    ]);
  }
  const refBonafide = scores.reference_raw_score ?? scores.reference_bonafide_logit;
  const suspBonafide = scores.suspected_raw_score ?? scores.suspected_bonafide_logit;
  if (refBonafide != null && suspBonafide != null) {
    resultRows.push([
      'Audio 1 AASIST Logits (Bonafide / Spoof)',
      `${Number(refBonafide).toFixed(4)} / ${Number(scores.reference_spoof_logit ?? 0).toFixed(4)}`,
    ]);
    resultRows.push([
      'Audio 2 AASIST Logits (Bonafide / Spoof)',
      `${Number(suspBonafide).toFixed(4)} / ${Number(scores.suspected_spoof_logit ?? 0).toFixed(4)}`,
    ]);
  }
  if (record.processing_time_ms != null) {
    resultRows.push(['Server Inference Time', `${Number(record.processing_time_ms).toFixed(1)} ms`]);
  }

  const windowRows = Array.isArray(details.window_scores)
    ? details.window_scores.map((w) => [
        `W${(w.window_index ?? 0) + 1}`,
        `${Number(w.start_sec || 0).toFixed(2)}s - ${Number(w.end_sec || 0).toFixed(2)}s`,
        String(w.result || '').toUpperCase(),
        Number(w.raw_score || 0).toFixed(3),
        Number(w.spoof_logit || 0).toFixed(3),
        Number(w.logit_margin || 0).toFixed(3),
      ])
    : [];

  const acousticRows = [];
  if (acoustics) {
    if (acoustics.rms_energy != null) acousticRows.push(['Measured RMS Energy', String(acoustics.rms_energy)]);
    if (acoustics.peak_amplitude != null) acousticRows.push(['Measured Peak Amplitude', String(acoustics.peak_amplitude)]);
    if (acoustics.zero_crossing_rate_hz != null) {
      acousticRows.push(['Measured Zero-Crossing Rate', `${acoustics.zero_crossing_rate_hz} Hz`]);
    }
    if (acoustics.estimated_f0_hz != null) {
      acousticRows.push(['Estimated Fundamental Pitch (F0)', `${acoustics.estimated_f0_hz} Hz`]);
    }
  }

  const qualityRows = [
    ...buildAudioQualityPdfRows(details.audio_quality),
    ...buildAudioQualityPdfRows(details.audio1_quality, 'Audio 1'),
    ...buildAudioQualityPdfRows(details.audio2_quality, 'Audio 2'),
  ];

  const whyBullets =
    Array.isArray(details.why_this_result) && details.why_this_result.length > 0
      ? details.why_this_result
      : [details.explanation || `Saved backend prediction for ${record.analysis_type}: ${record.analysis_result}.`];

  const models = record.model_versions || {};
  const modelSummary = Object.entries(models)
    .map(([k, v]) => {
      if (v && typeof v === 'object') {
        const label = [v.name, v.version].filter(Boolean).join(' · ');
        return `${k.toUpperCase()}: ${label || 'Official checkpoint'}`;
      }
      return `${k}: ${v}`;
    })
    .join(' | ');

  const visImages = resolveImagesFromVisualizationSnapshot(details.visualization_snapshot, {
    isAuthenticated,
  });

  return {
    type: 'history',
    analysisCategory: record.analysis_category || 'quick_analysis',
    reportTitle: record.title || 'Saved VoiceGuard Analysis Report',
    reportId: String(record.id || ''),
    analyzedAt: details.analyzed_at_utc || record.created_at,
    audioRows,
    resultRows,
    windowRows,
    whyBullets,
    acousticRows,
    qualityRows,
    visualization_snapshot: details.visualization_snapshot || null,
    ...visImages,
    visualizationUnavailableReason:
      'Visualizations unavailable: no stored waveform/spectrogram snapshot exists for this legacy record.',
    technicalRows: [
      ['Models & Pipeline Version', modelSummary || 'Pretrained AASIST / ECAPA-TDNN'],
      ['Audio Storage Policy', 'Original audio bytes and biometric embeddings are never stored on the server.'],
      ['Authoritative Saved UTC', details.analyzed_at_utc || String(record.created_at || 'N/A')],
    ],
  };
}
