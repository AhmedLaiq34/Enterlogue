"use client";

import { useEffect, useRef, useState } from "react";
import { Pause, Play } from "lucide-react";

export const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

const STEP = 6; // pixels from one bar to the next
const EVERY = 70; // milliseconds of sound in one bar

function drawBar(pen: CanvasRenderingContext2D, x: number, level: number, height: number) {
  const tall = Math.max(3, level * height);
  pen.beginPath();
  pen.roundRect(x, (height - tall) / 2, 3, tall, 1.5);
  pen.fill();
}

// Bars that follow the voice while it is recorded: the newest on the right, the older ones moving left.
export function LiveBars({ stream }: { stream: MediaStream }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [seconds, setSeconds] = useState(0);
  const [quiet, setQuiet] = useState(false);

  useEffect(() => {
    const context = new AudioContext();
    void context.resume();
    const analyser = context.createAnalyser();
    analyser.fftSize = 1024;
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const levels: number[] = [];
    const began = performance.now();
    let last = began;
    let peak = 0;
    let heard = began;
    let frame = requestAnimationFrame(function paint(now) {
      frame = requestAnimationFrame(paint);
      analyser.getFloatTimeDomainData(samples);
      const loud = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
      peak = Math.max(peak, loud);
      if (loud > 0.004) heard = now;
      if (now - last >= EVERY) {
        levels.push(Math.min(1, Math.sqrt(peak * 3))); // the root lets a soft voice be seen too
        peak = 0;
        last = now;
        setSeconds(Math.floor((now - began) / 1000));
        setQuiet(now - heard > 3000);
      }
      const board = canvas.current;
      const pen = board?.getContext("2d");
      if (!board || !pen) return;
      const { clientWidth: width, clientHeight: height } = board;
      const scale = devicePixelRatio || 1;
      if (board.width !== Math.round(width * scale)) board.width = Math.round(width * scale);
      if (board.height !== Math.round(height * scale)) board.height = Math.round(height * scale);
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      pen.clearRect(0, 0, width, height);
      pen.fillStyle = getComputedStyle(board).color;
      const slide = still ? 0 : (Math.min(now - last, EVERY) / EVERY) * STEP;
      for (let i = 0, x = width - STEP - slide; x > -STEP; i++, x -= STEP) {
        const level = levels[levels.length - 1 - i];
        pen.globalAlpha = level === undefined ? 0.25 : 1;
        drawBar(pen, x, level ?? 0, height);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      void context.close();
    };
  }, [stream]);

  return (
    <>
      <span className="voice-time" role="timer">
        <i aria-hidden /> {clock(seconds)}
      </span>
      <canvas ref={canvas} className="voice-bars" aria-hidden />
      <span className="sr-only" role="status">
        Recording
      </span>
      {quiet && (
        <p className="voice-hint" role="status">
          I can’t hear you. Move closer or check your microphone.
        </p>
      )}
    </>
  );
}

const BARS = 48;
type Shape = { levels: number[]; seconds: number };

async function shapeOf(file: File): Promise<Shape> {
  // A low rate keeps a long clip small in memory; it is only for drawing.
  const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await file.arrayBuffer());
  const data = sound.getChannelData(0);
  const size = Math.max(1, Math.floor(data.length / BARS));
  const levels = Array.from({ length: BARS }, (_, bar) => {
    let sum = 0;
    for (let i = bar * size; i < (bar + 1) * size && i < data.length; i++) sum += data[i] * data[i];
    return Math.sqrt(sum / size);
  });
  const top = Math.max(...levels, 0.001);
  return { levels: levels.map((level) => level / top), seconds: sound.duration };
}

// A recorded or uploaded clip, to play back. `working` moves the bars while the clip is being read.
export function Clip({ file, working }: { file: File; working: boolean }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [url, setUrl] = useState("");
  const [shape, setShape] = useState<Shape | null>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);

  useEffect(() => {
    let current = true;
    const next = URL.createObjectURL(file);
    setUrl(next);
    setShape(null);
    setAt(0);
    setPlaying(false);
    // A clip this browser cannot draw is still sent and can still be played; it only has no bars.
    shapeOf(file).then(
      (made) => current && setShape(made),
      () => {},
    );
    return () => {
      current = false;
      URL.revokeObjectURL(next);
    };
  }, [file]);

  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      setAt(audio.current?.currentTime ?? 0);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  return (
    <>
      <audio
        ref={audio}
        src={url || undefined}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setAt(0);
        }}
      />
      <button
        type="button"
        className="voice-round secondary"
        aria-label={playing ? "Pause" : "Play your voice note"}
        onClick={() => {
          if (playing) audio.current?.pause();
          else void audio.current?.play().catch(() => setPlaying(false));
        }}
      >
        {playing ? <Pause size={17} aria-hidden /> : <Play size={17} aria-hidden />}
      </button>
      {shape ? (
        <span className={`voice-shape${working ? " working" : ""}`} aria-hidden>
          {shape.levels.map((level, i) => (
            <i
              key={i}
              data-played={(playing || at > 0) && i / BARS <= at / shape.seconds ? true : undefined}
              style={{ height: `${Math.max(10, level * 100)}%`, animationDelay: `${i * 35}ms` }}
            />
          ))}
        </span>
      ) : (
        <span className="voice-name">{file.name}</span>
      )}
      {shape && <span className="voice-time">{clock(playing || at > 0 ? at : shape.seconds)}</span>}
    </>
  );
}
