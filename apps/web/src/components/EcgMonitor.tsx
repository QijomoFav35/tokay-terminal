"use client";

import type { PulseStatus } from "@skim/core";
import { useEffect, useRef } from "react";

interface EcgMonitorProps {
  bpm: number;
  status: PulseStatus;
  symbol: string;
  hazardPct: number;
}

/**
 * Tactile Hospital ECG Heartbeat Canvas driven directly by live CoinGecko pool hazard/BPM.
 * Cleanly stops animation frames on unmount.
 */
export function EcgMonitor({ bpm, status, symbol, hazardPct }: EcgMonitorProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;

    const strokeColor =
      status === "HEALTHY"
        ? "#22C55E"
        : status === "UNSTABLE"
          ? "#F59E0B"
          : "#EF4444";

    const waveY = (t: number, activeBpm: number): number => {
      if (activeBpm <= 0) {
        return (Math.sin(t * 25) * 0.015);
      }
      const period = Math.max(0.42, 60 / activeBpm);
      const local = (t % period) / period;

      // Realistic P-QRS-T cardiac waveform
      if (local > 0.12 && local < 0.2) {
        return -0.14 * Math.sin(((local - 0.12) / 0.08) * Math.PI);
      }
      if (local >= 0.24 && local < 0.27) {
        return 0.18 * ((local - 0.24) / 0.03);
      }
      if (local >= 0.27 && local < 0.31) {
        return -0.88 * Math.sin(((local - 0.27) / 0.04) * Math.PI);
      }
      if (local >= 0.31 && local < 0.35) {
        return 0.34 * Math.sin(((local - 0.31) / 0.04) * Math.PI);
      }
      if (local >= 0.45 && local < 0.6) {
        return -0.24 * Math.sin(((local - 0.45) / 0.15) * Math.PI);
      }
      return Math.sin(t * 9) * 0.012;
    };

    const draw = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = canvas.clientWidth || 520;
      const height = canvas.clientHeight || 120;
      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = "#0B0D10";
      ctx.fillRect(0, 0, width, height);

      // Subtle medical oscilloscope baselines
      ctx.strokeStyle = "#161A22";
      ctx.lineWidth = 1;
      for (let y = 24; y < height; y += 24) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Draw ECG trace
      const midY = height * 0.56;
      const amp = height * 0.4;
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.beginPath();

      const secondsVisible = 3.2;
      for (let x = 0; x <= width; x += 2) {
        const sampleT = phase + (x / width) * secondsVisible;
        const y = midY + waveY(sampleT, bpm) * amp;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Leading live sweep dot
      const endY = midY + waveY(phase + secondsVisible, bpm) * amp;
      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.arc(width - 3, endY, 3.2, 0, Math.PI * 2);
      ctx.fill();

      phase += 0.016;
      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => window.cancelAnimationFrame(rafId);
  }, [bpm, status]);

  return (
    <div className="overflow-hidden rounded-lg border border-[#1E222A] bg-[#0B0D10]">
      <div className="flex items-center justify-between border-b border-[#1A1D24] px-3.5 py-2 text-xs">
        <div className="flex items-center gap-2">
          <span
            className={`h-2 w-2 rounded-full ${
              status === "HEALTHY"
                ? "bg-green-500"
                : status === "UNSTABLE"
                  ? "bg-amber-400"
                  : "bg-red-500"
            }`}
          />
          <span className="font-mono font-semibold text-white">{symbol}</span>
          <span className="text-zinc-500">24h pulse monitor</span>
        </div>
        <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
          <span className="text-zinc-400">{bpm} BPM</span>
          <span
            className={
              status === "HEALTHY"
                ? "text-green-400"
                : status === "UNSTABLE"
                  ? "text-amber-400"
                  : "text-red-400"
            }
          >
            {hazardPct}% risk score
          </span>
        </div>
      </div>
      <canvas
        ref={canvasRef}
        className="block h-[112px] w-full"
        aria-label={`Live ECG pulse monitor for ${symbol}`}
      />
    </div>
  );
}
