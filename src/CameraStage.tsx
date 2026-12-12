import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";
import type { NormalizedLandmark } from "@mediapipe/tasks-vision";
import {
  defaultDots,
  frameAspect,
  insertDot,
  moveDot,
  nearestDot,
  nearestEdge,
  cropToGarment,
  paintGarment,
  paintGuides,
  projectDots,
  removeDot,
  torsoAnchor,
  type Anchor,
  type Dot,
} from "./shirtMesh";

export type CameraHandle = {
  capture: () => string | null;
};

type Wear = "still" | "follow";

type Props = {
  garmentUrl: string | null;
  fittedUrl?: string | null;
  statusNote?: string | null;
  polishing?: boolean;
  polishPercent?: number;
  canPolish?: boolean;
  onPolish?: () => void;
  bind: (handle: CameraHandle) => void;
  onFrame?: (heightOverWidth: number) => void;
  onCommit?: (heightOverWidth: number) => void;
  onStill?: (still: Blob) => void;
};

const LOCAL_MODEL = "/models/pose_landmarker_lite.task";
const REMOTE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

export function CameraStage({
  garmentUrl,
  fittedUrl,
  statusNote,
  polishing,
  polishPercent,
  canPolish,
  onPolish,
  bind,
  onFrame,
  onCommit,
  onStill,
}: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const garmentRef = useRef<CanvasImageSource | null>(null);
  const fittedRef = useRef<HTMLImageElement | null>(null);
  const bindRef = useRef(bind);
  const onFrameRef = useRef(onFrame);
  const onCommitRef = useRef(onCommit);
  const onStillRef = useRef(onStill);
  const commitTimer = useRef(0);
  const dotsRef = useRef<Dot[]>(defaultDots());
  const selectedRef = useRef<number | null>(null);
  const wearRef = useRef<Wear>("still");
  const stillRef = useRef<HTMLCanvasElement | null>(null);
  const stillAnchorRef = useRef<Anchor | null>(null);
  const liveAnchorRef = useRef<Anchor | null>(null);
  const pointsRef = useRef<ReturnType<typeof projectDots>>(null);
  const cropRef = useRef<Rect | null>(null);
  const dragIndex = useRef<number | null>(null);
  const reportedAspect = useRef(0);
  bindRef.current = bind;
  onFrameRef.current = onFrame;
  onCommitRef.current = onCommit;
  onStillRef.current = onStill;
  const [coach, setCoach] = useState("Starting the camera…");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [wear, setWear] = useState<Wear>("still");
  const [showPolish, setShowPolish] = useState(false);
  const showPolishRef = useRef(false);
  const [locked, setLocked] = useState(false);
  const [canLock, setCanLock] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; index: number } | null>(null);
  wearRef.current = wear;
  showPolishRef.current = showPolish;

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    bindRef.current({
      capture: () => captureFrame(video),
    });
  }, []);

  useEffect(() => {
    let cancel = false;
    garmentRef.current = null;
    if (!garmentUrl) return;
    void loadGarment(garmentUrl).then((image) => {
      if (!cancel) garmentRef.current = image;
    });
    return () => {
      cancel = true;
    };
  }, [garmentUrl]);

  useEffect(() => {
    if (fittedUrl) setShowPolish(true);
  }, [fittedUrl]);

  useEffect(() => {
    fittedRef.current = null;
    if (!fittedUrl) return;
    let cancel = false;
    const image = new Image();
    image.onload = () => {
      if (!cancel) fittedRef.current = image;
    };
    image.src = fittedUrl;
    return () => {
      cancel = true;
    };
  }, [fittedUrl]);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let stopped = false;
    let raf = 0;
    let stream: MediaStream | null = null;
    let landmarker: PoseLandmarker | null = null;
    let smooth: NormalizedLandmark[] | null = null;
    let lastTs = 0;
    let lastCoach = "";
    let poseFailed = false;
    let crop: Rect | null = null;
    let ready = false;

    const setCoachOnce = (next: string) => {
      if (next === lastCoach) return;
      lastCoach = next;
      setCoach(next);
    };

    const reportAspect = (points: NonNullable<ReturnType<typeof projectDots>>) => {
      const aspect = frameAspect(points);
      if (Math.abs(aspect - reportedAspect.current) < 0.04) return;
      reportedAspect.current = aspect;
      onFrameRef.current?.(aspect);
    };

    const draw = () => {
      if (stopped || !video.videoWidth) return;
      const stage = canvas.parentElement;
      if (!stage) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(stage.clientWidth * dpr));
      const height = Math.max(1, Math.round(stage.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      let landmarks: NormalizedLandmark[] | undefined;
      if (landmarker) {
        try {
          const ts = Math.max(lastTs + 1, Math.round(performance.now()));
          lastTs = ts;
          landmarks = landmarker.detectForVideo(video, ts).landmarks[0];
        } catch {
          landmarks = undefined;
        }
      }
      if (landmarks) smooth = smoothLandmarks(smooth, landmarks);
      const pose = smooth ?? undefined;
      const nextCrop = frameCrop(pose, video.videoWidth, video.videoHeight, width / height);
      crop = smoothRect(crop, nextCrop);
      cropRef.current = crop;

      const liveAnchor =
        pose && torsoReady(pose)
          ? torsoAnchor(pose, video.videoWidth, video.videoHeight, crop, width, height)
          : null;
      if (liveAnchor) liveAnchorRef.current = liveAnchor;
      const nextReady = Boolean(liveAnchor);
      if (nextReady !== ready) {
        ready = nextReady;
        setCanLock(nextReady);
      }

      if (dotsRef.current.some((dot) => /crown|head|jaw|neck|hem/i.test(dot.label))) {
        dotsRef.current = defaultDots();
        selectedRef.current = null;
      }

      const showingStill = wearRef.current === "still" && stillRef.current && stillAnchorRef.current;
      const anchor = showingStill ? stillAnchorRef.current : liveAnchorRef.current;
      const points = anchor ? projectDots(dotsRef.current, anchor, width, height) : null;
      pointsRef.current = points;

      ctx.clearRect(0, 0, width, height);
      const fitted = wearRef.current === "still" && showPolishRef.current ? fittedRef.current : null;
      if (fitted && showingStill) {
        const scale = Math.min(width / fitted.naturalWidth, height / fitted.naturalHeight);
        const w = fitted.naturalWidth * scale;
        const h = fitted.naturalHeight * scale;
        ctx.fillStyle = "#100e0c";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(fitted, (width - w) / 2, (height - h) / 2, w, h);
        setCoachOnce("Press Adjust dots to move the outline.");
        return;
      }
      if (showingStill && stillRef.current) {
        ctx.drawImage(stillRef.current, 0, 0, width, height);
        setCoachOnce("Drag each label onto the shoulder, chest, waist, or hip.");
      } else {
        ctx.save();
        ctx.translate(width, 0);
        ctx.scale(-1, 1);
        ctx.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, width, height);
        ctx.restore();
        setCoachOnce(
          wearRef.current === "follow"
            ? "Follow moves each dot you placed as your shoulders move."
            : coachFor(pose, Boolean(landmarker), poseFailed),
        );
      }

      if (points) {
        reportAspect(points);
        const garment = garmentRef.current;
        if (garment) paintGarment(ctx, points, garment);
        const editing = Boolean(showingStill);
        paintGuides(
          ctx,
          points,
          dotsRef.current.map((dot) => dot.label),
          true,
          editing ? selectedRef.current : null,
        );
      }
    };

    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: "user",
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
        });
        if (stopped) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        video.srcObject = stream;
        await widenCamera(stream);
        await video.play();
        if (stopped) return;
        setCoachOnce("Step into frame, head to hips. Then capture.");
        raf = requestAnimationFrame(loop);
      } catch (error) {
        if (!stopped) {
          setCameraError(error instanceof Error ? error.message : "Camera permission failed.");
          setCoachOnce("Camera is blocked. Allow it in the browser, then reload.");
        }
        return;
      }

      try {
        const vision = await FilesetResolver.forVisionTasks("/mediapipe");
        const created = await createLandmarker(vision);
        if (stopped) {
          created.close();
          return;
        }
        landmarker = created;
      } catch {
        poseFailed = true;
        if (!stopped) setCoachOnce("Pose tracking is off. Listings will still work.");
      }
    })();

    return () => {
      stopped = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((track) => track.stop());
      landmarker?.close();
    };
  }, []);

  function lockFrame() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const crop = cropRef.current;
    const anchor = liveAnchorRef.current;
    if (!video?.videoWidth || !canvas || !crop || !anchor) return;
    const snap = document.createElement("canvas");
    snap.width = canvas.width;
    snap.height = canvas.height;
    const ctx = snap.getContext("2d");
    if (!ctx) return;
    ctx.translate(snap.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, crop.x, crop.y, crop.w, crop.h, 0, 0, snap.width, snap.height);
    stillRef.current = snap;
    stillAnchorRef.current = anchor;
    setLocked(true);
    void exportStill(snap).then((blob) => {
      if (blob) onStillRef.current?.(blob);
    });
    setWear("still");
    window.clearTimeout(commitTimer.current);
    commitTimer.current = window.setTimeout(() => {
      if (dragIndex.current != null) return;
      commitFit();
    }, 1200);
  }

  function commitFit() {
    const canvas = canvasRef.current;
    const anchor = stillAnchorRef.current ?? liveAnchorRef.current;
    if (!canvas || !anchor) return;
    const points = projectDots(dotsRef.current, anchor, canvas.width, canvas.height);
    if (!points) return;
    const aspect = frameAspect(points);
    reportedAspect.current = aspect;
    onCommitRef.current?.(aspect);
  }

  function hitRadius(canvas: HTMLCanvasElement) {
    const rect = canvas.getBoundingClientRect();
    return 22 * (canvas.width / Math.max(1, rect.width));
  }

  function selectDot(index: number | null) {
    selectedRef.current = index;
    setMenu(null);
  }

  function deleteDot(index: number) {
    const next = removeDot(dotsRef.current, index);
    if (next === dotsRef.current) return;
    dotsRef.current = next;
    selectDot(null);
    commitFit();
  }

  function pointerAt(event: { clientX: number; clientY: number }) {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  }

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0) return;
    setMenu(null);
    if ((showPolishRef.current && fittedRef.current) || wear !== "still" || !stillRef.current || !stillAnchorRef.current) return;
    const points = pointsRef.current;
    const point = pointerAt(event);
    const canvas = canvasRef.current;
    if (!points || !point || !canvas) return;
    const index = nearestDot(points, point.x, point.y, hitRadius(canvas));
    selectDot(index);
    if (index == null) return;
    dragIndex.current = index;
    window.clearTimeout(commitTimer.current);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    const index = dragIndex.current;
    const canvas = canvasRef.current;
    const anchor = stillAnchorRef.current;
    const point = pointerAt(event);
    if (index == null || !canvas || !anchor || !point) return;
    dotsRef.current = moveDot(dotsRef.current, index, anchor, canvas.width, canvas.height, point.x, point.y);
  }

  function onPointerUp() {
    if (dragIndex.current == null) return;
    dragIndex.current = null;
    commitFit();
  }

  function onDoubleClick(event: MouseEvent<HTMLCanvasElement>) {
    if ((showPolishRef.current && fittedRef.current) || wear !== "still" || !stillAnchorRef.current) return;
    const points = pointsRef.current;
    const canvas = canvasRef.current;
    const point = pointerAt(event);
    if (!points || !canvas || !point) return;
    if (nearestDot(points, point.x, point.y, hitRadius(canvas)) != null) return;
    const edge = nearestEdge(points, point.x, point.y, hitRadius(canvas) * 1.3);
    if (edge == null) return;
    dotsRef.current = insertDot(dotsRef.current, edge, stillAnchorRef.current, canvas.width, canvas.height, point.x, point.y);
    selectDot(edge + 1);
    commitFit();
  }

  function onContextMenu(event: MouseEvent<HTMLCanvasElement>) {
    event.preventDefault();
    if ((showPolishRef.current && fittedRef.current) || wear !== "still" || !stillRef.current) return;
    const points = pointsRef.current;
    const canvas = canvasRef.current;
    const point = pointerAt(event);
    const stage = canvas?.parentElement?.getBoundingClientRect();
    if (!points || !canvas || !point || !stage) return;
    const index = nearestDot(points, point.x, point.y, hitRadius(canvas));
    if (index == null) {
      setMenu(null);
      return;
    }
    selectDot(index);
    setMenu({ x: event.clientX - stage.left, y: event.clientY - stage.top, index });
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      if (showPolishRef.current && fittedRef.current && wearRef.current === "still") return;
      const index = selectedRef.current;
      if (index == null) return;
      event.preventDefault();
      deleteDot(index);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="stage">
      <video ref={videoRef} playsInline muted autoPlay />
      <canvas
        ref={canvasRef}
        className={locked && wear === "still" && !(showPolish && fittedUrl) ? "editing" : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      />
      <div className="stage-tools">
        <button type="button" className={wear === "still" ? "on" : undefined} onClick={() => setWear("still")}>
          Still
        </button>
        <button type="button" className={wear === "follow" ? "on" : undefined} onClick={() => setWear("follow")}>
          Follow
        </button>
        <button type="button" className="polish-btn" onClick={onPolish} disabled={!canPolish || polishing}>
          {polishing ? "Polishing" : "AI polish"}
        </button>
        {fittedUrl ? (
          <button type="button" onClick={() => setShowPolish((on) => !on)}>
            {showPolish ? "Adjust dots" : "Polished photo"}
          </button>
        ) : null}
      </div>
      {polishing ? (
        <div className="polish-wait" aria-live="polite">
          <strong>{Math.max(0, Math.min(100, Math.round(polishPercent ?? 0)))}%</strong>
          <div className="polish-bar">
            <span style={{ width: `${Math.max(0, Math.min(100, polishPercent ?? 0))}%` }} />
          </div>
          <p>Polishing the photo</p>
        </div>
      ) : null}
      <div className="stage-hud">
        <span className="live-pip">{wear === "follow" ? "Follow" : "Still"}</span>
        <p>{statusNote ?? cameraError ?? coach}</p>
      </div>
      <button type="button" className="capture-btn" onClick={lockFrame} disabled={!canLock}>
        Capture
      </button>
      {menu ? (
        <div className="dot-menu" style={{ left: menu.x, top: menu.y }}>
          <button type="button" onClick={() => deleteDot(menu.index)}>
            Delete
          </button>
        </div>
      ) : null}
    </div>
  );
}

async function createLandmarker(vision: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>) {
  const models = [LOCAL_MODEL, REMOTE_MODEL];
  const delegates = ["GPU", "CPU"] as const;
  let last: unknown;
  for (const modelAssetPath of models) {
    for (const delegate of delegates) {
      try {
        return await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath, delegate },
          runningMode: "VIDEO",
          numPoses: 1,
          minPoseDetectionConfidence: 0.4,
          minPosePresenceConfidence: 0.4,
          minTrackingConfidence: 0.4,
        });
      } catch (error) {
        last = error;
      }
    }
  }
  throw last instanceof Error ? last : new Error("Pose tracking failed to load.");
}

function exportStill(snap: HTMLCanvasElement): Promise<Blob | null> {
  const scale = Math.min(1, 1024 / snap.width);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(snap.width * scale));
  canvas.height = Math.max(1, Math.round(snap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(snap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.85));
}

function captureFrame(video: HTMLVideoElement): string | null {
  if (!video.videoWidth) return null;
  const scale = Math.min(1, 720 / video.videoWidth);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.72);
}

function smoothLandmarks(prev: NormalizedLandmark[] | null, next: NormalizedLandmark[]) {
  if (!prev || prev.length !== next.length) return next.map((point) => ({ ...point }));
  return next.map((point, index) => ({
    ...point,
    x: prev[index].x * 0.62 + point.x * 0.38,
    y: prev[index].y * 0.62 + point.y * 0.38,
  }));
}

function visible(point: NormalizedLandmark | undefined) {
  return (point?.visibility ?? 0) > 0.45;
}

function torsoReady(landmarks: NormalizedLandmark[]) {
  return visible(landmarks[11]) && visible(landmarks[12]) && visible(landmarks[23]) && visible(landmarks[24]);
}

function coachFor(landmarks: NormalizedLandmark[] | undefined, poseReady: boolean, poseFailed: boolean) {
  if (poseFailed) return "Pose tracking is off. Listings will still work.";
  if (!poseReady) return "Starting body tracking…";
  if (!landmarks) return "Step into frame, head to hips. Then capture.";
  const nose = landmarks[0];
  const hips = [landmarks[23], landmarks[24]];
  if (!visible(nose) || nose.y < 0.02) return "Tilt up so your face is in frame.";
  if (!visible(landmarks[11]) || !visible(landmarks[12])) return "Bring both shoulders into frame.";
  if (!hips.every(visible) || Math.max(hips[0].y, hips[1].y) > 0.98) return "Step back until your hips show.";
  if (nose.y > 0.4) return "Step back a little. Head to hips.";
  return "Framing is good. Capture, then drag the dots.";
}

type Rect = { x: number; y: number; w: number; h: number };

function frameCrop(pose: NormalizedLandmark[] | undefined, videoWidth: number, videoHeight: number, aspect: number): Rect {
  const fitted = coverRect(videoWidth, videoHeight, aspect);
  if (!pose || !torsoReady(pose) || !visible(pose[0])) return fitted;
  const xOf = (index: number) => pose[index].x * videoWidth;
  const yOf = (index: number) => pose[index].y * videoHeight;
  const shoulderSpan = Math.hypot(xOf(11) - xOf(12), yOf(11) - yOf(12));
  const top = Math.min(yOf(0), yOf(11), yOf(12)) - shoulderSpan * 0.95;
  const bottom = Math.max(yOf(23), yOf(24)) + shoulderSpan * 0.45;
  const midX = (xOf(11) + xOf(12) + xOf(23) + xOf(24)) / 4;
  let height = Math.max(bottom - top, shoulderSpan * 2.4);
  let width = height * aspect;
  const minWidth = shoulderSpan * 3.4;
  if (width < minWidth) {
    width = minWidth;
    height = width / aspect;
  }
  return clampRect(
    { x: midX - width / 2, y: (top + bottom) / 2 - height / 2, w: width, h: height },
    videoWidth,
    videoHeight,
    aspect,
  );
}

function coverRect(videoWidth: number, videoHeight: number, aspect: number): Rect {
  let width = videoWidth;
  let height = width / aspect;
  if (height > videoHeight) {
    height = videoHeight;
    width = height * aspect;
  }
  return { x: (videoWidth - width) / 2, y: (videoHeight - height) / 2, w: width, h: height };
}

function clampRect(rect: Rect, videoWidth: number, videoHeight: number, aspect: number): Rect {
  let { w, h } = rect;
  if (w > videoWidth) {
    w = videoWidth;
    h = w / aspect;
  }
  if (h > videoHeight) {
    h = videoHeight;
    w = h * aspect;
  }
  return {
    x: Math.min(Math.max(0, rect.x), Math.max(0, videoWidth - w)),
    y: Math.min(Math.max(0, rect.y), Math.max(0, videoHeight - h)),
    w,
    h,
  };
}

function smoothRect(prev: Rect | null, next: Rect): Rect {
  if (!prev) return next;
  const keep = 0.84;
  return {
    x: prev.x * keep + next.x * (1 - keep),
    y: prev.y * keep + next.y * (1 - keep),
    w: prev.w * keep + next.w * (1 - keep),
    h: prev.h * keep + next.h * (1 - keep),
  };
}

function loadGarment(url: string): Promise<CanvasImageSource | null> {
  const load = (crossOrigin: boolean) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      if (crossOrigin) img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("image"));
      img.src = url;
    });
  return load(true)
    .then((img) => cropToGarment(img))
    .catch(() => load(false).catch(() => null));
}

async function widenCamera(stream: MediaStream) {
  const track = stream.getVideoTracks()[0];
  if (!track?.getCapabilities) return;
  const caps = track.getCapabilities() as MediaTrackCapabilities & { zoom?: { min?: number } };
  if (caps.zoom?.min == null) return;
  try {
    const advanced = [{ zoom: caps.zoom.min }] as unknown as MediaTrackConstraintSet[];
    await track.applyConstraints({ advanced });
  } catch {
    // The browser keeps its own zoom.
  }
}
