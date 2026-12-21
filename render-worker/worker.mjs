#!/usr/bin/env node
import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { chromium } from 'playwright';

const execFileAsync = promisify(execFile);

process.on('unhandledRejection', (reason) => {
  console.error('[worker] Unhandled promise rejection (caught by safety net):', reason);
});

const DEFAULT_APP_URL = 'http://localhost:5173';
const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_RENDER_TIMEOUT_MS = 30 * 60 * 1000;

function parseArgs(argv) {
  const args = {
    input: null,
    output: null,
    url: null,
    quality: 'high',
    fps: 30,
    ffmpeg: false,
    timeout: DEFAULT_RENDER_TIMEOUT_MS,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    switch (token) {
      case '--input':
      case '-i':
        args.input = argv[++i] ?? null;
        break;
      case '--output':
      case '-o':
        args.output = argv[++i] ?? null;
        break;
      case '--url':
        args.url = argv[++i] ?? null;
        break;
      case '--quality':
        args.quality = argv[++i] ?? 'high';
        break;
      case '--fps':
        args.fps = Number(argv[++i] ?? 30);
        break;
      case '--ffmpeg':
        args.ffmpeg = true;
        break;
      case '--timeout':
        args.timeout = Number(argv[++i] ?? DEFAULT_RENDER_TIMEOUT_MS);
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        break;
    }
  }

  return args;
}

function printUsage() {
  console.log(`TrailReplay Render Worker

Local CLI mode:
  node worker.mjs --input path/to/file.replay --output out.mp4 [--url http://localhost:5173] [--quality high] [--fps 30] [--ffmpeg]

Cloudflare API polling mode:
  API_BASE_URL=https://trailreplay.com RENDER_WORKER_SECRET=... [APP_URL=...] [USE_FFMPEG=1] node worker.mjs
`);
}

function resolveUrl(baseUrl, maybeRelative) {
  if (!maybeRelative) return null;
  return new URL(maybeRelative, baseUrl).toString();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function reencodeWithFfmpeg(inputPath, outputPath) {
  await execFileAsync('ffmpeg', [
    '-y',
    '-i',
    inputPath,
    '-vf',
    'unsharp=3:3:0.35:3:3:0.0',
    '-c:v',
    'libx264',
    '-profile:v',
    'high',
    '-preset',
    'slow',
    '-crf',
    '16',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    outputPath,
  ]);
}

async function isFfmpegAvailable() {
  try {
    await execFileAsync('ffmpeg', ['-version']);
    return true;
  } catch {
    return false;
  }
}

async function isNvencAvailable() {
  try {
    await execFileAsync('ffmpeg', [
      '-f', 'lavfi',
      '-i', 'color=c=black:s=128x128:d=0.1',
      '-c:v', 'h264_nvenc',
      '-f', 'null',
      '-',
    ]);
    return true;
  } catch {
    return false;
  }
}

async function renderChunkOnPage({
  page,
  replayBase64,
  appUrl,
  quality,
  fps,
  gpuEnabled,
  ffmpegReady,
  nvencReady,
  useWebCodecs,
  chunkIndex,
  chunkCount,
  outputPath,
  timeoutMs,
  preloaded = false,
  onChunkProgress = () => {},
}) {
  page.on('pageerror', (err) => {
    console.error(`[browser chunk ${chunkIndex} pageerror]`, err.message);
  });
  const dialogMessages = [];
  page.on('dialog', async (dialog) => {
    const msg = dialog.message();
    console.error(`[browser chunk ${chunkIndex} dialog]`, msg);
    dialogMessages.push(msg);
    await dialog.dismiss().catch(() => {});
  });

  let ffmpegProc = null;
  let ffmpegDone = null;
  let sinkCompletedResolve = null;
  let sinkCompletedReject = null;
  const sinkCompletedPromise = new Promise((resolve, reject) => {
    sinkCompletedResolve = resolve;
    sinkCompletedReject = reject;
  });

  const useFfmpegSink = !useWebCodecs && ffmpegReady;
  if (useFfmpegSink) {
    await page.exposeFunction('__trSinkInit', async ({ fps: targetFps }) => {
      const stderrChunks = [];
      const videoCodecArgs = nvencReady
        ? [
            '-c:v', 'h264_nvenc',
            '-profile:v', 'high',
            '-preset', 'p4',
            '-rc', 'vbr',
            '-cq', '20',
            '-maxrate', '8M',
            '-bufsize', '16M',
          ]
        : [
            '-c:v', 'libx264',
            '-profile:v', 'high',
            '-preset', 'medium',
            '-crf', gpuEnabled ? '20' : '21',
            '-maxrate', '8M',
            '-bufsize', '16M',
          ];
      ffmpegProc = spawn(
        'ffmpeg',
        [
          '-y',
          '-f', 'image2pipe',
          '-vcodec', 'mjpeg',
          '-framerate', String(targetFps || 30),
          '-i', 'pipe:0',
          '-vf', 'unsharp=3:3:0.35:3:3:0.0',
          ...videoCodecArgs,
          '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart',
          outputPath,
        ],
        { stdio: ['pipe', 'ignore', 'pipe'] },
      );
      ffmpegProc.stderr.on('data', (chunk) => stderrChunks.push(chunk));
      ffmpegDone = new Promise((resolve, reject) => {
        ffmpegProc.on('error', reject);
        ffmpegProc.on('close', (code) => {
          if (code === 0) resolve();
          else reject(new Error(`ffmpeg exited with code ${code}: ${Buffer.concat(stderrChunks).toString().slice(-400)}`));
        });
      });
    });

    await page.exposeFunction('__trSinkPushFrame', async (jpegBase64) => {
      if (!ffmpegProc || !ffmpegProc.stdin.writable) {
        throw new Error('FFmpeg stdin is not writable');
      }
      const buf = Buffer.from(jpegBase64, 'base64');
      if (!ffmpegProc.stdin.write(buf)) {
        await new Promise((resolve) => ffmpegProc.stdin.once('drain', resolve));
      }
    });

    await page.exposeFunction('__trSinkFinish', async () => {
      try {
        if (ffmpegProc && ffmpegProc.stdin.writable) {
          ffmpegProc.stdin.end();
        }
        if (ffmpegDone) await ffmpegDone;
        sinkCompletedResolve();
      } catch (err) {
        sinkCompletedReject(err);
        throw err;
      }
    });

    await page.exposeFunction('__trSinkAbort', async () => {
      try {
        ffmpegProc?.kill('SIGKILL');
      } catch {
        // ignore
      }
    });

    const installSink = () => {
      window.__TRAILREPLAY_FRAME_SINK__ = {
        init: (cfg) => window.__trSinkInit(cfg),
        pushFrame: (b64) => window.__trSinkPushFrame(b64),
        finish: () => window.__trSinkFinish(),
        abort: () => window.__trSinkAbort(),
      };
    };
    if (preloaded) {
      await page.evaluate(installSink);
    } else {
      await page.addInitScript(installSink);
    }
  }

  if (!preloaded) {
    const targetUrl = `${appUrl.replace(/\/$/, '')}/?headlessRender=1&localStudioDownload=1`;
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForFunction(
      () => Boolean(window.__TRAILREPLAY_RENDER__?.loadReplayBase64),
      null,
      { timeout: 60_000 },
    );
    await page.evaluate(
      async ({ base64 }) => {
        await window.__TRAILREPLAY_RENDER__.loadReplayBase64(base64, 'project.replay');
      },
      { base64: replayBase64 },
    );
  }

  await page.evaluate(
    async ({ renderQuality, renderFps, isGpu, cIndex, cCount }) => {
      const api = window.__TRAILREPLAY_RENDER__;
      const overrides = {
        format: 'mp4',
        qualityMode: isGpu ? 'studio' : 'standard',
      };
      if (renderQuality) overrides.quality = renderQuality === 'ultra' ? 'high' : renderQuality;
      if (renderFps) overrides.fps = Math.min(30, renderFps);
      api.setExportSettings(overrides);
      api.clampMaxQuality?.('high');
      api.setChunkConfig?.(cCount > 1 ? { index: cIndex, total: cCount } : null);
      if (typeof api.preloadRouteTiles === 'function') {
        await api.preloadRouteTiles(cCount > 1 ? 3 : 4);
      }
    },
    { renderQuality: quality || null, renderFps: fps || null, isGpu: gpuEnabled, cIndex: chunkIndex, cCount: chunkCount },
  );

  if (chunkCount > 1 && chunkIndex > 0) {
    // Stagger parallel chunk launches slightly so all 3 MapLibre 3D contexts
    // don't spike GPU/tile initialization on the exact same millisecond.
    await new Promise((resolve) => setTimeout(resolve, chunkIndex * 750));
  }

  const downloadPromise = useFfmpegSink ? null : page.waitForEvent('download', { timeout: timeoutMs });

  await page.evaluate(async () => {
    const deadline = Date.now() + 15_000;
    while (true) {
      try {
        await window.__TRAILREPLAY_RENDER__.startExport();
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('Export starter is not mounted') && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 400));
          continue;
        }
        throw err;
      }
    }
  });

  let idleChecks = 0;
  let lastPct = 0;
  let abortReject = null;
  const abortPromise = new Promise((_, reject) => {
    abortReject = reject;
  });
  // Prevent Node 22 from crashing the whole container on an unhandled rejection
  // if abortReject fires while useFfmpegSink is racing sinkCompletedPromise.
  abortPromise.catch(() => {});
  if (sinkCompletedPromise) sinkCompletedPromise.catch(() => {});

  const progressTimer = setInterval(async () => {
    try {
      if (dialogMessages.length > 0) {
        clearInterval(progressTimer);
        const err = new Error(`Browser alert blocked export: ${dialogMessages.join('; ')}`);
        sinkCompletedReject(err);
        abortReject(err);
        return;
      }
      const status = await page.evaluate(() => window.__TRAILREPLAY_RENDER__?.getStatus());
      if (status && typeof status.exportProgress === 'number') {
        if (!status.isExporting && status.exportProgress === 0) {
          idleChecks += 1;
          // Allow up to 60s (40 * 1.5s) for heavy 3-tab GPU + tile warm-up before aborting.
          if (idleChecks >= 40) {
            clearInterval(progressTimer);
            const err = new Error(`Chunk ${chunkIndex} export did not start (stage: ${status.exportStage || 'idle'})`);
            sinkCompletedReject(err);
            abortReject(err);
            return;
          }
        } else {
          idleChecks = 0;
        }
        if (status.exportProgress > lastPct) {
          lastPct = status.exportProgress;
          onChunkProgress(lastPct);
        }
      }
    } catch {
      // Ignore transient evaluation errors while finalizing.
    }
  }, 1500);

  try {
    if (useFfmpegSink) {
      await Promise.race([
        sinkCompletedPromise,
        abortPromise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Chunk ${chunkIndex} timed out after ${timeoutMs}ms`)), timeoutMs),
        ),
      ]);
    } else {
      const download = await Promise.race([
        downloadPromise,
        abortPromise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Chunk ${chunkIndex} timed out after ${timeoutMs}ms`)), timeoutMs),
        ),
      ]);
      await download.saveAs(outputPath);
    }
    onChunkProgress(100);
  } finally {
    clearInterval(progressTimer);
    ffmpegDone?.catch(() => {});
    try {
      ffmpegProc?.kill('SIGKILL');
    } catch {
      // ignore
    }
  }
}

function viewportConfigForAspectRatio(aspectRatio, gpuEnabled) {
  switch (aspectRatio) {
    case '9:16':
    case '4:5':
    case '1:1':
      // Match a desktop Retina screen's CSS height (~960px, >=1024px wide so
      // desktop ExportPanel stays mounted) with dpr=2 so MapLibre's zoom,
      // pitch/horizon, and overlay framing match Mac 1-for-1 without the tall
      // 1920px CSS frustum exposing a 40% sky band.
      return gpuEnabled
        ? { viewport: { width: 1024, height: 960 }, deviceScaleFactor: 2 }
        : { viewport: { width: 1024, height: 720 }, deviceScaleFactor: 1 };
    case '16:9':
    default:
      return gpuEnabled
        ? { viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 }
        : { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 };
  }
}

async function concatMp4Chunks(chunkPaths, outputPath, workDir) {
  const listPath = path.join(workDir, 'chunks.txt');
  const content = chunkPaths.map((p) => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
  await writeFile(listPath, content, 'utf8');
  await execFileAsync('ffmpeg', [
    '-y',
    '-f', 'concat',
    '-safe', '0',
    '-i', listPath,
    '-c', 'copy',
    '-movflags', '+faststart',
    outputPath,
  ]);
}

async function renderReplay({
  replayBuffer,
  appUrl,
  quality = 'high',
  fps = 30,
  useFfmpeg = false,
  timeoutMs = DEFAULT_RENDER_TIMEOUT_MS,
  onProgress = async () => {},
}) {
  const workDir = await mkdtemp(path.join(tmpdir(), 'trailreplay-render-'));
  const finalOutputPath = path.join(workDir, 'final-output.mp4');

  const gpuEnabled = /^(1|true|yes)$/i.test(process.env.GPU_ENABLED || '');
  const browserArgs = gpuEnabled
    ? [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu-sandbox',
        '--enable-webgl',
        '--enable-gpu-rasterization',
        '--ignore-gpu-blocklist',
        '--use-gl=angle',
        '--use-angle=vulkan',
        '--enable-features=Vulkan',
      ]
    : [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu-memory-buffer-video-frames',
        '--renderer-process-limit=1',
        '--enable-webgl',
        '--enable-unsafe-swiftshader',
        '--ignore-gpu-blocklist',
        '--use-gl=angle',
        '--use-angle=swiftshader-webgl',
      ];

  const browser = await chromium.launch({
    headless: true,
    ...(gpuEnabled ? { channel: 'chromium' } : {}),
    args: browserArgs,
  });

  const ffmpegReady = await isFfmpegAvailable();
  const nvencReady = gpuEnabled && ffmpegReady ? await isNvencAvailable() : false;
  const contexts = [];

  try {
    const context0 = await browser.newContext({
      acceptDownloads: true,
      viewport: gpuEnabled ? { width: 1920, height: 1080 } : { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    });
    contexts.push(context0);
    const page0 = await context0.newPage();

    const targetUrl = `${appUrl.replace(/\/$/, '')}/?headlessRender=1&localStudioDownload=1`;
    await onProgress(10, 'Opening TrailReplay studio renderer');
    await page0.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page0.waitForFunction(
      () => Boolean(window.__TRAILREPLAY_RENDER__?.loadReplayBase64),
      null,
      { timeout: 60_000 },
    );

    const probe = await page0.evaluate(async () => {
      let vendor = 'none';
      let renderer = 'none';
      try {
        const canvas = document.createElement('canvas');
        const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
        if (gl) {
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          vendor = ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR);
          renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
        }
      } catch (e) {
        renderer = String(e);
      }
      let webCodecsH264 = false;
      try {
        if (typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined') {
          const sup = await VideoEncoder.isConfigSupported({
            codec: 'avc1.640033',
            width: 1920,
            height: 1080,
            bitrate: 8_000_000,
            framerate: 30,
            avc: { format: 'avc' },
            hardwareAcceleration: 'prefer-hardware',
          });
          if (sup.supported) {
            webCodecsH264 = true;
          } else {
            const sw = await VideoEncoder.isConfigSupported({
              codec: 'avc1.640033',
              width: 1920,
              height: 1080,
              bitrate: 8_000_000,
              framerate: 30,
              avc: { format: 'avc' },
              hardwareAcceleration: 'no-preference',
            });
            webCodecsH264 = Boolean(sw.supported);
          }
        }
      } catch {
        webCodecsH264 = false;
      }
      return { vendor, renderer, webCodecsH264 };
    });

    const useWebCodecs = gpuEnabled && probe.webCodecsH264 && process.env.FORCE_FFMPEG_SINK !== '1';
    const encoderLabel = useWebCodecs
      ? 'WebCodecs-direct'
      : nvencReady
        ? 'FFmpeg-h264_nvenc'
        : 'FFmpeg-libx264';
    console.log(
      `[worker] WebGL=${probe.renderer} (gpu=${gpuEnabled}), encoder=${encoderLabel}`,
    );

    await onProgress(18, `Loading .replay project (${encoderLabel})`);
    const replayBase64 = replayBuffer.toString('base64');
    const loaded = await page0.evaluate(
      async ({ base64 }) => window.__TRAILREPLAY_RENDER__.loadReplayBase64(base64, 'project.replay'),
      { base64: replayBase64 },
    );

    const targetConfig = viewportConfigForAspectRatio(loaded?.aspectRatio || '16:9', gpuEnabled);
    const targetViewport = targetConfig.viewport;
    const targetDpr = targetConfig.deviceScaleFactor;
    let chunk0Page = page0;
    let chunk0Preloaded = true;
    if (targetDpr !== 1) {
      // Playwright cannot change deviceScaleFactor on an existing context, so
      // spin up a fresh Retina context for chunk 0 matching chunks 1..N.
      const ctx0Retina = await browser.newContext({
        acceptDownloads: true,
        viewport: targetViewport,
        deviceScaleFactor: targetDpr,
      });
      contexts.push(ctx0Retina);
      chunk0Page = await ctx0Retina.newPage();
      chunk0Preloaded = false;
      await context0.close().catch(() => {});
    } else if (targetViewport.width !== (gpuEnabled ? 1920 : 1280) || targetViewport.height !== (gpuEnabled ? 1080 : 720)) {
      await page0.setViewportSize(targetViewport);
      await sleep(350);
    }

    // Default to 3 parallel chunks on NVIDIA L4 GPU (each chunk snaps & runs
    // 60-frame camera convergence + full tile/terrain settle for seamless joins).
    const requestedChunks = gpuEnabled
      ? Math.max(1, Math.min(4, Number(process.env.PARALLEL_CHUNKS || 3)))
      : 1;
    const effectiveDurationMs = loaded?.totalDurationMs > 0 ? loaded.totalDurationMs : 30_000;
    const chunkCount =
      requestedChunks > 1 && ffmpegReady && effectiveDurationMs >= 12_000
        ? requestedChunks
        : 1;

    console.log(
      `[worker] Rendering with ${chunkCount} parallel chunk(s) (duration=${effectiveDurationMs}ms, aspect=${loaded?.aspectRatio || '16:9'}, viewport=${targetViewport.width}x${targetViewport.height}@${targetDpr}x, encoder=${encoderLabel})`,
    );
    await onProgress(24, `Rendering ${chunkCount > 1 ? `${chunkCount} parallel chunks` : 'video'} on NVIDIA L4`);

    const chunkProgress = new Array(chunkCount).fill(0);
    let lastReported = 24;
    const reportCombined = () => {
      const avg = chunkProgress.reduce((sum, val) => sum + val, 0) / chunkCount;
      const mapped = Math.min(92, Math.max(25, Math.round(25 + (avg / 100) * 67)));
      if (mapped > lastReported) {
        lastReported = mapped;
        void onProgress(mapped, `Rendering (${chunkCount}x parallel) — ${Math.round(avg)}%`);
      }
    };

    const chunkPaths = Array.from({ length: chunkCount }, (_, i) => path.join(workDir, `chunk-${i}.mp4`));
    const chunkTasks = [];

    chunkTasks.push(
      renderChunkOnPage({
        page: chunk0Page,
        replayBase64,
        appUrl,
        quality,
        fps,
        gpuEnabled,
        ffmpegReady,
        nvencReady,
        useWebCodecs,
        chunkIndex: 0,
        chunkCount,
        outputPath: chunkPaths[0],
        timeoutMs,
        preloaded: chunk0Preloaded,
        onChunkProgress: (pct) => {
          chunkProgress[0] = pct;
          reportCombined();
        },
      }),
    );

    for (let i = 1; i < chunkCount; i += 1) {
      const ctx = await browser.newContext({
        acceptDownloads: true,
        viewport: targetViewport,
        deviceScaleFactor: targetDpr,
      });
      contexts.push(ctx);
      const p = await ctx.newPage();
      chunkTasks.push(
        renderChunkOnPage({
          page: p,
          replayBase64,
          appUrl,
          quality,
          fps,
          gpuEnabled,
          ffmpegReady,
          useWebCodecs,
          chunkIndex: i,
          chunkCount,
          outputPath: chunkPaths[i],
          timeoutMs,
          preloaded: false,
          onChunkProgress: (pct) => {
            chunkProgress[i] = pct;
            reportCombined();
          },
        }),
      );
    }

    await Promise.all(chunkTasks);

    if (chunkCount > 1) {
      await onProgress(93, 'Concatenating parallel segments');
      await concatMp4Chunks(chunkPaths, finalOutputPath, workDir);
      return await readFile(finalOutputPath);
    }
    return await readFile(chunkPaths[0]);
  } finally {
    for (const ctx of contexts) {
      await ctx.close().catch(() => {});
    }
    await browser.close().catch(() => {});
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function reportJobUpdate(updateUrl, secret, payload) {
  if (!updateUrl) return;
  const response = await fetch(updateUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new Error(`Failed to update job (${response.status}): ${body}`);
  }
}

const MULTIPART_THRESHOLD_BYTES = 50 * 1024 * 1024;
const MULTIPART_CHUNK_BYTES = 20 * 1024 * 1024;

async function uploadJobVideo(updateUrl, secret, mp4Buffer) {
  if (mp4Buffer.length <= MULTIPART_THRESHOLD_BYTES) {
    const response = await fetch(updateUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'video/mp4',
      },
      body: mp4Buffer,
    });
    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`Failed to upload MP4 (${response.status}): ${body}`);
    }
    return;
  }

  // Upload large MP4s (>50 MB) in 20 MB R2 multipart chunks to stay well under
  // Cloudflare Workers' 100 MB per-request body limit.
  const sep = updateUrl.includes('?') ? '&' : '?';
  const startRes = await fetch(`${updateUrl}${sep}upload=start`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}` },
  });
  if (!startRes.ok) {
    const body = await startRes.text().catch(() => '');
    throw new Error(`Failed to start multipart MP4 upload (${startRes.status}): ${body}`);
  }
  const { uploadId } = await startRes.json();
  const parts = [];
  let partNumber = 1;
  for (let offset = 0; offset < mp4Buffer.length; offset += MULTIPART_CHUNK_BYTES) {
    const chunk = mp4Buffer.subarray(offset, Math.min(mp4Buffer.length, offset + MULTIPART_CHUNK_BYTES));
    const partRes = await fetch(
      `${updateUrl}${sep}upload=part&uploadId=${encodeURIComponent(uploadId)}&partNumber=${partNumber}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/octet-stream',
        },
        body: chunk,
      },
    );
    if (!partRes.ok) {
      const body = await partRes.text().catch(() => '');
      throw new Error(`Failed to upload MP4 part ${partNumber} (${partRes.status}): ${body}`);
    }
    const uploaded = await partRes.json();
    parts.push({ partNumber: uploaded.partNumber, etag: uploaded.etag });
    partNumber += 1;
  }

  const completeRes = await fetch(
    `${updateUrl}${sep}upload=complete&uploadId=${encodeURIComponent(uploadId)}`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ parts, outputBytes: mp4Buffer.length }),
    },
  );
  if (!completeRes.ok) {
    const body = await completeRes.text().catch(() => '');
    throw new Error(`Failed to complete multipart MP4 upload (${completeRes.status}): ${body}`);
  }
}

async function runLocalCli(args) {
  if (!args.input || !args.output) {
    printUsage();
    process.exitCode = 1;
    return;
  }

  const appUrl = args.url || process.env.APP_URL || DEFAULT_APP_URL;
  const replayBuffer = await readFile(path.resolve(args.input));

  console.log(`Rendering ${args.input} via ${appUrl} (quality=${args.quality}, fps=${args.fps}, ffmpeg=${args.ffmpeg})`);
  const mp4Buffer = await renderReplay({
    replayBuffer,
    appUrl,
    quality: args.quality,
    fps: args.fps,
    useFfmpeg: args.ffmpeg,
    timeoutMs: args.timeout,
    onProgress: async (progress, message) => {
      console.log(`[${progress}%] ${message}`);
    },
  });

  const outputPath = path.resolve(args.output);
  await writeFile(outputPath, mp4Buffer);
  console.log(`Saved rendered video to ${outputPath} (${mp4Buffer.length} bytes)`);
}

async function runPollingLoop(args) {
  const apiBaseUrl = process.env.API_BASE_URL.replace(/\/$/, '');
  const secret = process.env.RENDER_WORKER_SECRET;
  const appUrl = (args.url || process.env.APP_URL || apiBaseUrl).replace(/\/$/, '');
  const pollIntervalMs = Number(process.env.POLL_INTERVAL_MS || DEFAULT_POLL_INTERVAL_MS);
  const useFfmpeg = process.env.USE_FFMPEG
    ? /^(1|true|yes)$/i.test(process.env.USE_FFMPEG)
    : true;
  const timeoutMs = Number(process.env.RENDER_TIMEOUT_MS || args.timeout || DEFAULT_RENDER_TIMEOUT_MS);

  let stopping = false;
  const handleSignal = (signal) => {
    console.log(`Received ${signal}, stopping after current iteration...`);
    stopping = true;
  };
  process.on('SIGINT', handleSignal);
  process.on('SIGTERM', handleSignal);

  console.log(`Starting TrailReplay render worker polling ${apiBaseUrl}/api/render-jobs/claim (app=${appUrl}, ffmpeg=${useFfmpeg})`);

  while (!stopping) {
    try {
      const claimRes = await fetch(`${apiBaseUrl}/api/render-jobs/claim`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
      });

      if (claimRes.status === 204) {
        await sleep(pollIntervalMs);
        continue;
      }

      if (!claimRes.ok) {
        const body = await claimRes.text().catch(() => '');
        console.error(`Claim request failed (${claimRes.status}): ${body}`);
        await sleep(pollIntervalMs);
        continue;
      }

      const claimData = await claimRes.json().catch(() => null);
      const job = claimData?.job ?? claimData;
      if (!job || !job.id) {
        await sleep(pollIntervalMs);
        continue;
      }

      const inputUrl = resolveUrl(apiBaseUrl, job.inputUrl);
      const updateUrl = resolveUrl(apiBaseUrl, job.updateUrl);
      const quality = job.quality || job.options?.quality || null;
      const fps = job.fps || job.options?.fps ? Number(job.fps || job.options?.fps) : null;

      console.log(`Claimed render job ${job.id} (quality=${quality}, fps=${fps})`);

      try {
        await reportJobUpdate(updateUrl, secret, {
          status: 'processing',
          progress: 5,
          message: 'Downloading .replay input',
        });

        const inputRes = await fetch(inputUrl, {
          headers: { Authorization: `Bearer ${secret}` },
        });
        if (!inputRes.ok) {
          throw new Error(`Failed to download .replay input (${inputRes.status})`);
        }
        const replayBuffer = Buffer.from(await inputRes.arrayBuffer());

        const mp4Buffer = await renderReplay({
          replayBuffer,
          appUrl,
          quality,
          fps,
          useFfmpeg,
          timeoutMs,
          onProgress: async (progress, message) => {
            await reportJobUpdate(updateUrl, secret, {
              status: 'processing',
              progress,
              message,
            }).catch((err) => {
              console.warn(`[job ${job.id}] progress update failed:`, err.message);
            });
          },
        });

        await reportJobUpdate(updateUrl, secret, {
          status: 'processing',
          progress: 95,
          message: 'Uploading rendered MP4',
        }).catch(() => {});

        await uploadJobVideo(updateUrl, secret, mp4Buffer);
        console.log(`Completed render job ${job.id} (${mp4Buffer.length} bytes)`);
      } catch (jobErr) {
        console.error(`Render job ${job.id} failed:`, jobErr);
        await reportJobUpdate(updateUrl, secret, {
          status: 'failed',
          error: jobErr instanceof Error ? jobErr.message : String(jobErr),
        }).catch((reportErr) => {
          console.error(`Failed to report failure for job ${job.id}:`, reportErr.message);
        });
      }
    } catch (loopErr) {
      console.error('Worker polling error:', loopErr);
      await sleep(pollIntervalMs);
    }
  }
}

async function claimAndProcessOnce({ apiBaseUrl, secret, appUrl, useFfmpeg, timeoutMs }) {
  const claimRes = await fetch(`${apiBaseUrl}/api/render-jobs/claim`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({}),
  });

  if (claimRes.status === 204) return false;
  if (!claimRes.ok) {
    const body = await claimRes.text().catch(() => '');
    throw new Error(`Claim request failed (${claimRes.status}): ${body}`);
  }

  const claimData = await claimRes.json().catch(() => null);
  const job = claimData?.job ?? claimData;
  if (!job || !job.id) return false;

  const inputUrl = resolveUrl(apiBaseUrl, job.inputUrl);
  const updateUrl = resolveUrl(apiBaseUrl, job.updateUrl);
  const quality = job.quality || job.options?.quality || null;
  const fps = job.fps || job.options?.fps ? Number(job.fps || job.options?.fps) : null;

  console.log(`Claimed render job ${job.id} (quality=${quality ?? 'project'}, fps=${fps ?? 'project'})`);

  try {
    await reportJobUpdate(updateUrl, secret, {
      status: 'processing',
      progress: 5,
      message: 'Downloading .replay input',
    });

    const inputRes = await fetch(inputUrl, {
      headers: { Authorization: `Bearer ${secret}` },
    });
    if (!inputRes.ok) {
      throw new Error(`Failed to download .replay input (${inputRes.status})`);
    }
    const replayBuffer = Buffer.from(await inputRes.arrayBuffer());

    const mp4Buffer = await renderReplay({
      replayBuffer,
      appUrl,
      quality,
      fps,
      useFfmpeg,
      timeoutMs,
      onProgress: async (progress, message) => {
        await reportJobUpdate(updateUrl, secret, {
          status: 'processing',
          progress,
          message,
        }).catch((err) => {
          console.warn(`[job ${job.id}] progress update failed:`, err.message);
        });
      },
    });

    await reportJobUpdate(updateUrl, secret, {
      status: 'processing',
      progress: 95,
      message: 'Uploading rendered MP4',
    }).catch(() => {});

    await uploadJobVideo(updateUrl, secret, mp4Buffer);
    console.log(`Completed render job ${job.id} (${mp4Buffer.length} bytes)`);
  } catch (jobErr) {
    console.error(`Render job ${job.id} failed:`, jobErr);
    await reportJobUpdate(updateUrl, secret, {
      status: 'failed',
      error: jobErr instanceof Error ? jobErr.message : String(jobErr),
    }).catch((reportErr) => {
      console.error(`Failed to report failure for job ${job.id}:`, reportErr.message);
    });
  }

  return true;
}

async function runContainerHttpServer(args) {
  const apiBaseUrl = process.env.API_BASE_URL.replace(/\/$/, '');
  const secret = process.env.RENDER_WORKER_SECRET;
  const appUrl = (args.url || process.env.APP_URL || apiBaseUrl).replace(/\/$/, '');
  const useFfmpeg = process.env.USE_FFMPEG
    ? /^(1|true|yes)$/i.test(process.env.USE_FFMPEG)
    : true;
  const timeoutMs = Number(process.env.RENDER_TIMEOUT_MS || args.timeout || DEFAULT_RENDER_TIMEOUT_MS);
  const port = Number(process.env.PORT || 8080);

  let draining = false;
  const drainQueue = async () => {
    if (draining) return;
    draining = true;
    try {
      while (await claimAndProcessOnce({ apiBaseUrl, secret, appUrl, useFfmpeg, timeoutMs })) {
        // Keep draining until no queued jobs remain.
      }
    } catch (err) {
      console.error('Container drain error:', err);
    } finally {
      draining = false;
    }
  };

  const server = createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
    if (reqUrl.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, draining }));
      return;
    }
    if (reqUrl.pathname === '/gpu-check') {
      const expectedAuth = `Bearer ${secret}`;
      const providedAuth = req.headers.authorization || '';
      const providedHeaderSecret = req.headers['x-worker-secret'] || '';
      if (
        process.env.REQUIRE_PROCESS_AUTH === '1' &&
        providedAuth !== expectedAuth &&
        providedHeaderSecret !== secret
      ) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      void (async () => {
        const result = {
          gpuEnabled: /^(1|true|yes)$/i.test(process.env.GPU_ENABLED || ''),
          nvidiaSmi: null,
          vulkanSummary: null,
          nvidiaLibs: null,
          backends: {},
        };
        try {
          const { stdout } = await execFileAsync('nvidia-smi', ['--query-gpu=name,driver_version,memory.total', '--format=csv,noheader']);
          result.nvidiaSmi = stdout.trim();
        } catch (err) {
          result.nvidiaSmi = `err: ${err.message}`;
        }
        try {
          const { stdout } = await execFileAsync('sh', ['-c', 'ls /usr/local/nvidia/lib64 2>/dev/null | grep -iE "egl|glx|vk|vulkan" | head -n 20']);
          result.nvidiaLibs = stdout.trim().split('\n').filter(Boolean);
        } catch (err) {
          result.nvidiaLibs = [`err: ${err.message}`];
        }
        try {
          const { stdout } = await execFileAsync('sh', ['-c', 'vulkaninfo --summary 2>&1 | grep -iE "deviceName|driverName|GPU" | head -n 10']);
          result.vulkanSummary = stdout.trim().split('\n').filter(Boolean);
        } catch (err) {
          result.vulkanSummary = [`err: ${err.message}`];
        }
        const candidates = {
          vulkan: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=vulkan', '--enable-features=Vulkan', '--enable-gpu-rasterization'],
          egl: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=angle', '--use-angle=gl-egl', '--enable-gpu-rasterization'],
          glEgl: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu-sandbox', '--enable-webgl', '--ignore-gpu-blocklist', '--use-gl=egl', '--enable-gpu-rasterization'],
        };
        for (const [name, cArgs] of Object.entries(candidates)) {
          let b;
          try {
            b = await chromium.launch({ headless: true, channel: 'chromium', args: cArgs });
            const p = await b.newPage();
            result.backends[name] = await p.evaluate(() => {
              const c = document.createElement('canvas');
              const gl = c.getContext('webgl2') || c.getContext('webgl');
              if (!gl) return 'no-webgl';
              const ext = gl.getExtension('WEBGL_debug_renderer_info');
              return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
            });
          } catch (err) {
            result.backends[name] = `err: ${err.message}`;
          } finally {
            await b?.close().catch(() => {});
          }
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(result, null, 2));
      })();
      return;
    }
    if (reqUrl.pathname === '/process' && req.method === 'POST') {
      const expectedAuth = `Bearer ${secret}`;
      const providedAuth = req.headers.authorization || '';
      const providedHeaderSecret = req.headers['x-worker-secret'] || '';
      if (
        process.env.REQUIRE_PROCESS_AUTH === '1' &&
        providedAuth !== expectedAuth &&
        providedHeaderSecret !== secret
      ) {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'unauthorized' }));
        return;
      }
      if (/^(1|true|yes)$/i.test(process.env.AWAIT_PROCESS || '')) {
        void drainQueue().then(() => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ ok: true, status: 'drained' }));
        });
        return;
      }
      const status = draining ? 'already_running' : 'started';
      if (!draining) void drainQueue();
      res.writeHead(202, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, status }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not_found' }));
  });

  server.listen(port, '0.0.0.0', () => {
    console.log(`TrailReplay render container listening on :${port} (api=${apiBaseUrl})`);
    void drainQueue();
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }

  if (args.input) {
    await runLocalCli(args);
    return;
  }

  if (process.env.API_BASE_URL && process.env.RENDER_WORKER_SECRET) {
    if (/^(1|true|yes)$/i.test(process.env.CONTAINER_MODE || '')) {
      await runContainerHttpServer(args);
      return;
    }
    await runPollingLoop(args);
    return;
  }

  printUsage();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
