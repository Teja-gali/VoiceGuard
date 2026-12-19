import { useRef, useEffect } from 'react';
import { useTheme } from '../context/ThemeContext';

/**
 * Audio-Reactive Time-Domain Waveform Visualizer.
 * Switches smoothly between emerald (guest) and orange (authenticated).
 */
export const WaveformVisualizer = ({ waveform, className = '' }) => {
  const canvasRef = useRef(null);
  const { isAuthenticatedTheme } = useTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 300;
    const height = canvas.clientHeight || 120;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const centerY = height / 2;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.10)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, centerY);
    ctx.lineTo(width, centerY);
    ctx.stroke();

    const data = waveform && waveform.length ? waveform : new Uint8Array(64).fill(128);
    const len = data.length;
    const barWidth = width / len;

    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    if (isAuthenticatedTheme) {
      gradient.addColorStop(0, '#ffd98a');
      gradient.addColorStop(0.5, '#ffb231');
      gradient.addColorStop(1, '#c2660c');
    } else {
      gradient.addColorStop(0, '#c8ffe4');
      gradient.addColorStop(0.5, '#85f7be');
      gradient.addColorStop(1, '#056644');
    }
    ctx.fillStyle = gradient;

    for (let i = 0; i < len; i++) {
      const val = data[i];
      const dev = Math.abs((val || 128) - 128) / 128;
      const barHeight = Math.max(2, dev * height * 1.8);
      const x = i * barWidth;
      const y = centerY - barHeight / 2;
      ctx.fillRect(x, y, Math.max(1.5, barWidth * 0.75), barHeight);
    }
  }, [waveform, isAuthenticatedTheme]);

  return <canvas ref={canvasRef} className={className} style={{ width: '100%', height: '100%' }} />;
};

/**
 * Audio-Reactive Frequency-Domain Spectrogram Visualizer.
 */
export const SpectrogramVisualizer = ({ spectrum, className = '' }) => {
  const canvasRef = useRef(null);
  const { isAuthenticatedTheme } = useTheme();

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const dpr = window.devicePixelRatio || 1;
    const width = canvas.clientWidth || 300;
    const height = canvas.clientHeight || 120;
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, width, height);

    const data = spectrum && spectrum.length ? spectrum : new Uint8Array(64);
    const len = data.length;
    const barWidth = width / len;

    const gradient = ctx.createLinearGradient(0, height, 0, 0);
    if (isAuthenticatedTheme) {
      gradient.addColorStop(0, '#974600');
      gradient.addColorStop(0.45, '#e99419');
      gradient.addColorStop(0.85, '#ffb231');
      gradient.addColorStop(1, '#ffe4a8');
    } else {
      gradient.addColorStop(0, '#056644');
      gradient.addColorStop(0.45, '#10b981');
      gradient.addColorStop(0.85, '#85f7be');
      gradient.addColorStop(1, '#d1fae5');
    }

    ctx.fillStyle = gradient;
    for (let i = 0; i < len; i++) {
      const val = data[i] || 0;
      const norm = val / 255;
      const barHeight = Math.max(2, norm * height * 0.95);
      const x = i * barWidth;
      const y = height - barHeight;
      ctx.fillRect(x, y, Math.max(1.5, barWidth * 0.75), barHeight);
    }
  }, [spectrum, isAuthenticatedTheme]);

  return <canvas ref={canvasRef} className={className} style={{ width: '100%', height: '100%' }} />;
};
