import * as THREE from "three";

/** Half the opening of each lock ring, in radians. */
export const GAP = 0.36;

/** An open ring with a bevelled, rectangular profile, like a part from a lathe. The gap faces +x. */
export function ringGeometry(outer: number, inner: number, depth: number) {
  const s = new THREE.Shape(), cap = GAP * (1.5 / outer) * 0.86;
  s.absarc(0, 0, outer, cap, Math.PI * 2 - cap, false);
  s.absarc(0, 0, inner, Math.PI * 2 - cap * 1.04, cap * 1.04, true);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.028, bevelSize: 0.028, bevelSegments: 4, curveSegments: 120 });
  g.translate(0, 0, -depth / 2);
  return g;
}

const roundedRect = (w: number, h: number, r: number, x = -w / 2, y = -h / 2, s: THREE.Shape | THREE.Path = new THREE.Shape()) => {
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  return s;
};

export function tileGeometry() {
  const g = new THREE.ExtrudeGeometry(roundedRect(1.06, 1.06, 0.27) as THREE.Shape, { depth: 0.16, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 5, curveSegments: 24 });
  g.translate(0, 0, -0.08);
  return g;
}

const solid = (shapes: THREE.Shape[]) => new THREE.ExtrudeGeometry(shapes, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.014, bevelSize: 0.012, bevelSegments: 3, curveSegments: 20 });

export type IconName = "comment" | "message" | "delivery";
export const ICON_GEOMETRY: Record<IconName, () => THREE.BufferGeometry> = {
  comment: () => {
    const s = new THREE.Shape();
    s.absarc(0, 0.03, 0.27, -Math.PI * 0.68, Math.PI * 1.22, false);
    s.lineTo(-0.27, -0.3); s.closePath();
    for (const x of [-0.12, 0, 0.12]) s.holes.push(new THREE.Path().absarc(x, 0.03, 0.034, 0, Math.PI * 2, true));
    return solid([s]);
  },
  message: () => {
    const s = roundedRect(0.62, 0.44, 0.09) as THREE.Shape;
    const flap = new THREE.Path();
    flap.moveTo(-0.235, 0.125); flap.lineTo(0, -0.055); flap.lineTo(0.235, 0.125); flap.lineTo(0.235, 0.075); flap.lineTo(0, -0.108); flap.lineTo(-0.235, 0.075); flap.closePath();
    s.holes.push(flap);
    return solid([s]);
  },
  delivery: () => {
    const arrow = new THREE.Shape();
    arrow.moveTo(-0.05, 0.29); arrow.lineTo(0.05, 0.29); arrow.lineTo(0.05, 0.03); arrow.lineTo(0.17, 0.03); arrow.lineTo(0, -0.15); arrow.lineTo(-0.17, 0.03); arrow.lineTo(-0.05, 0.03); arrow.closePath();
    const tray = new THREE.Shape();
    tray.moveTo(-0.29, -0.08); tray.lineTo(-0.21, -0.08); tray.lineTo(-0.21, -0.21); tray.lineTo(0.21, -0.21); tray.lineTo(0.21, -0.08); tray.lineTo(0.29, -0.08); tray.lineTo(0.29, -0.29); tray.lineTo(-0.29, -0.29); tray.closePath();
    return solid([arrow, tray]);
  },
};

/** Fine turning marks, and the direction in which they stretch a reflection. Drawn once on a canvas. */
export function metalMaps() {
  const n = 512, rough = document.createElement("canvas"), direction = document.createElement("canvas");
  rough.width = rough.height = n; direction.width = direction.height = 128;
  const c = rough.getContext("2d")!;
  c.fillStyle = "#999"; c.fillRect(0, 0, n, n);
  for (let r = 0; r < n * 0.72; r += 0.7) { const v = 118 + Math.floor((Math.sin(r * 12.9898) * 43758.5453 % 1) * 70); c.strokeStyle = `rgb(${v},${v},${v})`; c.lineWidth = 0.9; c.beginPath(); c.arc(n / 2, n / 2, r, 0, Math.PI * 2); c.stroke(); }
  const d = direction.getContext("2d")!, img = d.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const a = Math.atan2(63.5 - y, x - 63.5) + Math.PI / 2, i = (y * 128 + x) * 4;
    img.data[i] = 127.5 + Math.cos(a) * 127.5; img.data[i + 1] = 127.5 + Math.sin(a) * 127.5; img.data[i + 2] = 255; img.data[i + 3] = 255;
  }
  d.putImageData(img, 0, 0);
  const texture = (canvas: HTMLCanvasElement) => {
    const t = new THREE.CanvasTexture(canvas);
    // Extruded shapes use their own x and y as texture coordinates.
    t.repeat.set(1 / 3.2, 1 / 3.2); t.offset.set(0.5, 0.5); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    return t;
  };
  return { rough: texture(rough), direction: texture(direction) };
}

export function dust(count: number) {
  const p = new Float32Array(count * 3);
  let seed = 7;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < count; i++) { p[i * 3] = (r() - 0.5) * 15; p[i * 3 + 1] = (r() - 0.5) * 8; p[i * 3 + 2] = (r() - 0.6) * 9; }
  return new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(p, 3));
}
