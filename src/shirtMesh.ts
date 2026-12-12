import type { NormalizedLandmark } from "@mediapipe/tasks-vision";

type XY = { x: number; y: number };
type Rect = { x: number; y: number; w: number; h: number };

export type Dot = { along: number; across: number; label: string };
export type Anchor = {
  leftShoulder: XY;
  rightShoulder: XY;
  leftHip: XY;
  rightHip: XY;
};

export function defaultDots(): Dot[] {
  return [
    { along: 0.02, across: -0.62, label: "Left shoulder" },
    { along: 0.32, across: -0.52, label: "Left chest" },
    { along: 0.58, across: -0.46, label: "Left waist" },
    { along: 0.9, across: -0.52, label: "Left hip" },
    { along: 0.9, across: 0.52, label: "Right hip" },
    { along: 0.58, across: 0.46, label: "Right waist" },
    { along: 0.32, across: 0.52, label: "Right chest" },
    { along: 0.02, across: 0.62, label: "Right shoulder" },
  ];
}

export function torsoAnchor(
  pose: NormalizedLandmark[],
  videoWidth: number,
  videoHeight: number,
  crop: Rect,
  width: number,
  height: number,
): Anchor | null {
  if (!pose[11] || !pose[12] || !pose[23] || !pose[24]) return null;
  const at = (index: number) => {
    const point = pointOnCanvas(pose, index, videoWidth, videoHeight, crop, width, height);
    return { x: point.x / width, y: point.y / height };
  };
  return {
    leftShoulder: at(11),
    rightShoulder: at(12),
    leftHip: at(23),
    rightHip: at(24),
  };
}

export function projectDots(dots: Dot[], anchor: Anchor, width: number, height: number): XY[] | null {
  const frame = torsoFrame(anchor, width, height);
  if (!frame) return null;
  return dots.map((dot) => place(frame, dot));
}

export function moveDot(dots: Dot[], index: number, anchor: Anchor, width: number, height: number, x: number, y: number): Dot[] {
  const dot = canvasToDot(anchor, width, height, x, y);
  if (!dot || !dots[index]) return dots;
  const next = dots.map((item) => ({ ...item }));
  next[index] = { ...dot, label: dots[index].label };
  return next;
}

export function insertDot(dots: Dot[], after: number, anchor: Anchor, width: number, height: number, x: number, y: number): Dot[] {
  const dot = canvasToDot(anchor, width, height, x, y);
  if (!dot) return dots;
  const next = dots.map((item) => ({ ...item }));
  next.splice(after + 1, 0, { ...dot, label: "Added" });
  return next;
}

export function removeDot(dots: Dot[], index: number): Dot[] {
  if (dots.length <= 3 || !dots[index]) return dots;
  return dots.filter((_, item) => item !== index);
}

export function frameAspect(points: XY[]): number {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return Math.max(1, maxY - minY) / Math.max(1, maxX - minX);
}

export function nearestDot(points: XY[], x: number, y: number, radius: number): number | null {
  let best = radius * radius;
  let index: number | null = null;
  points.forEach((point, item) => {
    const dist = (point.x - x) ** 2 + (point.y - y) ** 2;
    if (dist <= best) {
      best = dist;
      index = item;
    }
  });
  return index;
}

export function nearestEdge(points: XY[], x: number, y: number, maxDist: number): number | null {
  let best = maxDist * maxDist;
  let index: number | null = null;
  for (let item = 0; item < points.length; item += 1) {
    const start = points[item];
    const end = points[(item + 1) % points.length];
    const dist = segmentDistance(x, y, start, end);
    if (dist <= best) {
      best = dist;
      index = item;
    }
  }
  return index;
}

export function cropToGarment(img: CanvasImageSource): HTMLCanvasElement | CanvasImageSource {
  const width = sourceSize(img).w;
  const height = sourceSize(img).h;
  if (width < 8 || height < 8) return img;
  const src = document.createElement("canvas");
  src.width = width;
  src.height = height;
  const ctx = src.getContext("2d", { willReadFrequently: true });
  if (!ctx) return img;
  ctx.drawImage(img, 0, 0, width, height);
  let frame: ImageData;
  try {
    frame = ctx.getImageData(0, 0, width, height);
  } catch {
    return img;
  }
  const { data } = frame;
  const original = new Uint8ClampedArray(data);
  const background = cornerColor(data, width, height);
  let cleared = knockOut(data, width, height, background, 42);
  if (cleared > width * height * 0.72) {
    data.set(original);
    cleared = knockOut(data, width, height, background, 14);
    if (cleared > width * height * 0.72) data.set(original);
  }
  if (cleared < 8) data.set(original);
  const blob = new Uint8Array(width * height);
  let bestCount = 0;
  let best = { minX: 0, minY: 0, maxX: width - 1, maxY: height - 1 };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const start = y * width + x;
      if (blob[start] || data[start * 4 + 3] < 24) continue;
      const queue = [start];
      blob[start] = 1;
      let count = 0;
      let minX = x;
      let minY = y;
      let maxX = x;
      let maxY = y;
      while (queue.length > 0) {
        const pixel = queue.pop() as number;
        count += 1;
        const px = pixel % width;
        const py = (pixel / width) | 0;
        minX = Math.min(minX, px);
        minY = Math.min(minY, py);
        maxX = Math.max(maxX, px);
        maxY = Math.max(maxY, py);
        const neighbors = [pixel + 1, pixel - 1, pixel + width, pixel - width];
        for (const next of neighbors) {
          if (next < 0 || next >= width * height || blob[next] || data[next * 4 + 3] < 24) continue;
          const nx = next % width;
          const ny = (next / width) | 0;
          if (Math.abs(nx - px) + Math.abs(ny - py) !== 1) continue;
          blob[next] = 1;
          queue.push(next);
        }
      }
      if (count > bestCount) {
        bestCount = count;
        best = { minX, minY, maxX, maxY };
      }
    }
  }
  if (bestCount < width * height * 0.04) return img;
  ctx.putImageData(frame, 0, 0);
  const out = document.createElement("canvas");
  out.width = Math.max(1, best.maxX - best.minX + 1);
  out.height = Math.max(1, best.maxY - best.minY + 1);
  const outCtx = out.getContext("2d");
  if (!outCtx) return img;
  outCtx.drawImage(src, best.minX, best.minY, out.width, out.height, 0, 0, out.width, out.height);
  fillInterior(out);
  return out;
}

function cornerColor(data: Uint8ClampedArray, width: number, height: number): [number, number, number] {
  const points = [
    [2, 2],
    [width - 3, 2],
    [2, height - 3],
    [width - 3, height - 3],
  ];
  let r = 0;
  let g = 0;
  let b = 0;
  for (const [x, y] of points) {
    const index = (y * width + x) * 4;
    r += data[index];
    g += data[index + 1];
    b += data[index + 2];
  }
  return [r / points.length, g / points.length, b / points.length];
}

function knockOut(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  background: [number, number, number],
  maxDist: number,
) {
  const seen = new Uint8Array(width * height);
  const stack: number[] = [];
  let cleared = 0;
  const clear = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const pixel = y * width + x;
    if (seen[pixel]) return;
    const index = pixel * 4;
    const dist =
      Math.abs(data[index] - background[0]) +
      Math.abs(data[index + 1] - background[1]) +
      Math.abs(data[index + 2] - background[2]);
    if (dist > maxDist) return;
    seen[pixel] = 1;
    data[index + 3] = 0;
    cleared += 1;
    stack.push(pixel);
  };
  for (let x = 0; x < width; x += 1) {
    clear(x, 0);
    clear(x, height - 1);
  }
  for (let y = 0; y < height; y += 1) {
    clear(0, y);
    clear(width - 1, y);
  }
  while (stack.length > 0) {
    const pixel = stack.pop() as number;
    const x = pixel % width;
    const y = (pixel / width) | 0;
    clear(x + 1, y);
    clear(x - 1, y);
    clear(x, y + 1);
    clear(x, y - 1);
  }
  return cleared;
}

function fillInterior(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const { data, width, height } = frame;
  for (let y = 0; y < height; y += 1) {
    let left = -1;
    let right = -1;
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] > 24) {
        if (left < 0) left = x;
        right = x;
      }
    }
    if (left < 0) continue;
    let last = left;
    for (let x = left; x <= right; x += 1) {
      const index = (y * width + x) * 4;
      if (data[index + 3] > 24) {
        last = x;
        continue;
      }
      let next = x + 1;
      while (next <= right && data[(y * width + next) * 4 + 3] <= 24) next += 1;
      const from = next <= right && next - x < x - last ? next : last;
      const source = (y * width + from) * 4;
      data[index] = data[source];
      data[index + 1] = data[source + 1];
      data[index + 2] = data[source + 2];
      data[index + 3] = 255;
    }
  }
  ctx.putImageData(frame, 0, 0);
}

export function paintGarment(ctx: CanvasRenderingContext2D, points: XY[], garment: CanvasImageSource) {
  if (points.length < 3) return;
  const source = sourceSize(garment);
  const bounds = boundsOf(points);
  const slices = Math.min(160, Math.max(48, Math.round(bounds.height / 6)));
  for (let index = 0; index < slices; index += 1) {
    const y0 = bounds.minY + (bounds.height * index) / slices - (index === 0 ? 0 : 1);
    const y1 = bounds.minY + (bounds.height * (index + 1)) / slices + 1;
    const top = spanAt(points, y0 + 0.5);
    const bottom = spanAt(points, y1 - 0.5);
    if (!top || !bottom) continue;
    const v0 = index / slices;
    const v1 = (index + 1) / slices;
    const destLeft = Math.min(top.left, bottom.left);
    const destRight = Math.max(top.right, bottom.right);
    const sy = v0 * source.h;
    const sh = Math.max(1, (v1 - v0) * source.h);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(top.left, y0);
    ctx.lineTo(top.right, y0);
    ctx.lineTo(bottom.right, y1);
    ctx.lineTo(bottom.left, y1);
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(garment, 0, sy, source.w, sh, destLeft, y0, Math.max(1, destRight - destLeft), Math.max(1, y1 - y0));
    ctx.restore();
  }
}

export function paintGuides(
  ctx: CanvasRenderingContext2D,
  points: XY[],
  labels: string[],
  dots: boolean,
  selected: number | null,
) {
  if (points.length < 2) return;
  ctx.save();
  ctx.beginPath();
  points.forEach((point, index) => {
    if (index === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  });
  ctx.closePath();
  ctx.strokeStyle = "rgba(255, 244, 214, 0.92)";
  ctx.lineWidth = 2;
  ctx.stroke();
  if (dots) {
    const center = {
      x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
      y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
    };
    points.forEach((point, index) => {
      const on = index === selected;
      ctx.beginPath();
      ctx.arc(point.x, point.y, on ? 11 : 7, 0, Math.PI * 2);
      ctx.fillStyle = on ? "#a33b24" : "#fff4d6";
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = on ? "#fff4d6" : "#1b1714";
      ctx.stroke();
      const label = labels[index];
      if (label) {
      const dx = point.x - center.x;
      const dy = point.y - center.y;
      const length = Math.hypot(dx, dy) || 1;
      const lx = point.x + (dx / length) * 22;
      const ly = point.y + (dy / length) * 18;
      ctx.font = `600 ${Math.max(13, Math.round(ctx.canvas.width * 0.011))}px Outfit, sans-serif`;
      ctx.textAlign = dx > 10 ? "left" : dx < -10 ? "right" : "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(16, 14, 12, 0.75)";
      ctx.strokeText(label, lx, ly);
      ctx.fillStyle = on ? "#fff4d6" : "#f3ecdf";
      ctx.fillText(label, lx, ly);
      }
    });
  }
  ctx.restore();
}

type Frame = { shoulder: XY; down: XY; side: XY; torso: number; shoulderWidth: number };

function torsoFrame(anchor: Anchor, width: number, height: number): Frame | null {
  const leftShoulder = denorm(anchor.leftShoulder, width, height);
  const rightShoulder = denorm(anchor.rightShoulder, width, height);
  const hip = mid(denorm(anchor.leftHip, width, height), denorm(anchor.rightHip, width, height));
  const shoulder = mid(leftShoulder, rightShoulder);
  const down = unit(hip.x - shoulder.x, hip.y - shoulder.y);
  if (!down) return null;
  const torso = Math.hypot(hip.x - shoulder.x, hip.y - shoulder.y);
  const shoulderWidth = Math.hypot(rightShoulder.x - leftShoulder.x, rightShoulder.y - leftShoulder.y);
  if (torso < 8 || shoulderWidth < 8) return null;
  return { shoulder, down, side: { x: -down.y, y: down.x }, torso, shoulderWidth };
}

function place(frame: Frame, dot: Dot): XY {
  return {
    x: frame.shoulder.x + frame.down.x * frame.torso * dot.along + frame.side.x * frame.shoulderWidth * dot.across,
    y: frame.shoulder.y + frame.down.y * frame.torso * dot.along + frame.side.y * frame.shoulderWidth * dot.across,
  };
}

function canvasToDot(anchor: Anchor, width: number, height: number, x: number, y: number): Dot | null {
  const frame = torsoFrame(anchor, width, height);
  if (!frame) return null;
  const dx = x - frame.shoulder.x;
  const dy = y - frame.shoulder.y;
  return {
    along: (dx * frame.down.x + dy * frame.down.y) / frame.torso,
    across: (dx * frame.side.x + dy * frame.side.y) / frame.shoulderWidth,
    label: "",
  };
}

function spanAt(points: XY[], y: number) {
  const hits: number[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    if ((y < start.y && y < end.y) || (y > start.y && y > end.y) || start.y === end.y) continue;
    const t = (y - start.y) / (end.y - start.y);
    hits.push(start.x + (end.x - start.x) * t);
  }
  if (hits.length < 2) return null;
  return { left: Math.min(...hits), right: Math.max(...hits) };
}

function boundsOf(points: XY[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { minX, minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

function segmentDistance(x: number, y: number, start: XY, end: XY) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const length = dx * dx + dy * dy;
  if (length < 1) return (x - start.x) ** 2 + (y - start.y) ** 2;
  const t = Math.min(1, Math.max(0, ((x - start.x) * dx + (y - start.y) * dy) / length));
  const px = start.x + dx * t;
  const py = start.y + dy * t;
  return (x - px) ** 2 + (y - py) ** 2;
}

function sourceSize(image: CanvasImageSource) {
  if (image instanceof HTMLImageElement) return { w: image.naturalWidth || image.width, h: image.naturalHeight || image.height };
  if (image instanceof HTMLCanvasElement) return { w: image.width, h: image.height };
  if (image instanceof HTMLVideoElement) return { w: image.videoWidth, h: image.videoHeight };
  return { w: 768, h: 1024 };
}

function pointOnCanvas(
  pose: NormalizedLandmark[],
  index: number,
  videoWidth: number,
  videoHeight: number,
  crop: Rect,
  width: number,
  height: number,
): XY {
  const nx = (pose[index].x * videoWidth - crop.x) / crop.w;
  const ny = (pose[index].y * videoHeight - crop.y) / crop.h;
  return { x: (1 - nx) * width, y: ny * height };
}

function denorm(point: XY, width: number, height: number): XY {
  return { x: point.x * width, y: point.y * height };
}

function mid(a: XY, b: XY): XY {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function unit(x: number, y: number) {
  const length = Math.hypot(x, y);
  if (length < 1) return null;
  return { x: x / length, y: y / length };
}
