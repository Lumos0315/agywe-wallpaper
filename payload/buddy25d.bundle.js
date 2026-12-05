(function (globalScope) {
"use strict";
const __mod_skeleton_js = (() => {
const BONE_MATRIX_STRIDE = 6;
const PARALLAX_RANGE_X = 18;
const PARALLAX_RANGE_Y = 12;
function clamp(value, min, max) {
if (!Number.isFinite(value)) return min;
if (value < min) return min;
if (value > max) return max;
return value;
}
function finiteOr(value, fallback = 0) {
return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function cleanZero(value) {
return value === 0 ? 0 : value;
}
function computeTopologicalOrder(bones) {
const n = bones.length;
let alreadyTopological = true;
for (let i = 0; i < n; i++) {
const p = bones[i].parent;
if (p >= i) {
alreadyTopological = false;
break;
}
}
if (alreadyTopological) {
const order = new Int32Array(n);
for (let i = 0; i < n; i++) order[i] = i;
return order;
}
const order = [];
const state = new Uint8Array(n);
const visit = (idx) => {
if (state[idx] === 2) return;
if (state[idx] === 1) {
bones[idx].parent = -1;
return;
}
state[idx] = 1;
const p = bones[idx].parent;
if (p >= 0 && p < n) {
visit(p);
} else {
bones[idx].parent = -1;
}
state[idx] = 2;
order.push(idx);
};
for (let i = 0; i < n; i++) {
visit(i);
}
return Int32Array.from(order);
}
function invertAffine3x2(src, srcOff, dst, dstOff) {
const a = src[srcOff + 0];
const b = src[srcOff + 1];
const c = src[srcOff + 2];
const d = src[srcOff + 3];
const tx = src[srcOff + 4];
const ty = src[srcOff + 5];
const det = a * d - b * c;
if (!Number.isFinite(det) || Math.abs(det) < 1e-8) {
dst[dstOff + 0] = 1;
dst[dstOff + 1] = 0;
dst[dstOff + 2] = 0;
dst[dstOff + 3] = 1;
dst[dstOff + 4] = 0;
dst[dstOff + 5] = 0;
return;
}
const invDet = 1 / det;
const ia = d * invDet;
const ib = -b * invDet;
const ic = -c * invDet;
const id = a * invDet;
dst[dstOff + 0] = ia;
dst[dstOff + 1] = ib;
dst[dstOff + 2] = ic;
dst[dstOff + 3] = id;
dst[dstOff + 4] = -(ia * tx + ic * ty);
dst[dstOff + 5] = -(ib * tx + id * ty);
}
function mulAffine3x2(m1, o1, m2, o2, dst, od) {
const a1 = m1[o1 + 0];
const b1 = m1[o1 + 1];
const c1 = m1[o1 + 2];
const d1 = m1[o1 + 3];
const tx1 = m1[o1 + 4];
const ty1 = m1[o1 + 5];
const a2 = m2[o2 + 0];
const b2 = m2[o2 + 1];
const c2 = m2[o2 + 2];
const d2 = m2[o2 + 3];
const tx2 = m2[o2 + 4];
const ty2 = m2[o2 + 5];
dst[od + 0] = a1 * a2 + c1 * b2;
dst[od + 1] = b1 * a2 + d1 * b2;
dst[od + 2] = a1 * c2 + c1 * d2;
dst[od + 3] = b1 * c2 + d1 * d2;
dst[od + 4] = a1 * tx2 + c1 * ty2 + tx1;
dst[od + 5] = b1 * tx2 + d1 * ty2 + ty1;
}
class SkeletonRuntime {
constructor(rigDef, poseMode) {
const rawBones = Array.isArray(rigDef)
? rigDef
: Array.isArray(rigDef?.bones)
? rigDef.bones
: [];
const rawSlots = !Array.isArray(rigDef) && Array.isArray(rigDef?.slots) ? rigDef.slots : [];
const resolvedMode = poseMode ?? rigDef?.poseMode ?? "standard";
this.poseMode = resolvedMode === "native-bind" ? "native-bind" : "standard";
this.slots = rawSlots;
const n = rawBones.length;
this.boneCount = n;
this.bones = new Array(n);
this.boneIndexByName = new Map();
for (let i = 0; i < n; i++) {
const b = rawBones[i] || {};
const name = typeof b.name === "string" && b.name ? b.name : `bone_${i}`;
const parent = Number.isInteger(b.parent) && b.parent >= 0 && b.parent < n && b.parent !== i
? b.parent
: -1;
const bone = {
name,
parent,
restX: finiteOr(b.x, 0),
restY: finiteOr(b.y, 0),
restRot: finiteOr(b.rot, 0),
length: finiteOr(b.length, 0),
parallaxX: finiteOr(b.parallaxX, 0),
parallaxY: finiteOr(b.parallaxY, 0),
};
this.bones[i] = bone;
this.boneIndexByName.set(name, i);
}
this.solveOrder = computeTopologicalOrder(this.bones);
this.localX = new Float32Array(n);
this.localY = new Float32Array(n);
this.localRot = new Float32Array(n);
this.localScaleX = new Float32Array(n);
this.localScaleY = new Float32Array(n);
this.worldMatrices = new Float32Array(n * BONE_MATRIX_STRIDE);
this.bindWorldMatrices = new Float32Array(n * BONE_MATRIX_STRIDE);
this.invBindMatrices = new Float32Array(n * BONE_MATRIX_STRIDE);
this.skinMatrices = new Float32Array(n * BONE_MATRIX_STRIDE);
this.worldRots = new Float32Array(n);
this.params = {
headYaw: 0,
headPitch: 0,
bodyYaw: 0,
eyeX: 0,
eyeY: 0,
blinkL: 0,
blinkR: 0,
eyeOpenL: 1,
eyeOpenR: 1,
mouthState: "idle",
mouthOpen: 0,
blush: 0,
starEye: 0,
breath: 0,
emotion: "neutral",
};
this._dirty = true;
this._resetToRestLocal();
this._solveInto(this.bindWorldMatrices, this.worldRots);
for (let i = 0; i < n; i++) {
const off = i * BONE_MATRIX_STRIDE;
invertAffine3x2(this.bindWorldMatrices, off, this.invBindMatrices, off);
}
this.solveWorldMatrices();
}
_resetToRestLocal() {
for (let i = 0; i < this.boneCount; i++) {
const b = this.bones[i];
this.localX[i] = b.restX;
this.localY[i] = b.restY;
this.localRot[i] = b.restRot;
this.localScaleX[i] = 1;
this.localScaleY[i] = 1;
}
}
_solveInto(targetMatrices, targetWorldRots) {
for (let k = 0; k < this.solveOrder.length; k++) {
const i = this.solveOrder[k];
const p = this.bones[i].parent;
const lx = this.localX[i];
const ly = this.localY[i];
const lrot = this.localRot[i];
const sx = this.localScaleX[i];
const sy = this.localScaleY[i];
const cos = Math.cos(lrot);
const sin = Math.sin(lrot);
const la = cos * sx;
const lb = sin * sx;
const lc = -sin * sy;
const ld = cos * sy;
const off = i * BONE_MATRIX_STRIDE;
if (p < 0) {
targetMatrices[off + 0] = la;
targetMatrices[off + 1] = lb;
targetMatrices[off + 2] = lc;
targetMatrices[off + 3] = ld;
targetMatrices[off + 4] = lx;
targetMatrices[off + 5] = ly;
targetWorldRots[i] = lrot;
} else {
const pOff = p * BONE_MATRIX_STRIDE;
const pa = targetMatrices[pOff + 0];
const pb = targetMatrices[pOff + 1];
const pc = targetMatrices[pOff + 2];
const pd = targetMatrices[pOff + 3];
const ptx = targetMatrices[pOff + 4];
const pty = targetMatrices[pOff + 5];
targetMatrices[off + 0] = pa * la + pc * lb;
targetMatrices[off + 1] = pb * la + pd * lb;
targetMatrices[off + 2] = pa * lc + pc * ld;
targetMatrices[off + 3] = pb * lc + pd * ld;
targetMatrices[off + 4] = pa * lx + pc * ly + ptx;
targetMatrices[off + 5] = pb * lx + pd * ly + pty;
targetWorldRots[i] = targetWorldRots[p] + lrot;
}
}
}
setParams(params = {}) {
if (!params || typeof params !== "object") return this.params;
if (params.headYaw !== undefined || params.headX !== undefined) {
this.params.headYaw = clamp(finiteOr(params.headYaw ?? params.headX, this.params.headYaw), -1, 1);
}
if (params.headPitch !== undefined || params.headY !== undefined) {
this.params.headPitch = clamp(finiteOr(params.headPitch ?? params.headY, this.params.headPitch), -1, 1);
}
if (params.bodyYaw !== undefined || params.bodyX !== undefined) {
this.params.bodyYaw = clamp(finiteOr(params.bodyYaw ?? params.bodyX, this.params.bodyYaw), -1, 1);
}
if (params.eyeX !== undefined) {
this.params.eyeX = clamp(finiteOr(params.eyeX, this.params.eyeX), -1, 1);
}
if (params.eyeY !== undefined) {
this.params.eyeY = clamp(finiteOr(params.eyeY, this.params.eyeY), -1, 1);
}
if (params.blinkL !== undefined) {
this.params.blinkL = clamp(finiteOr(params.blinkL, this.params.blinkL), 0, 1);
this.params.eyeOpenL = 1 - this.params.blinkL;
} else if (params.eyeOpenL !== undefined) {
this.params.eyeOpenL = clamp(finiteOr(params.eyeOpenL, this.params.eyeOpenL), 0, 1);
this.params.blinkL = 1 - this.params.eyeOpenL;
}
if (params.blinkR !== undefined) {
this.params.blinkR = clamp(finiteOr(params.blinkR, this.params.blinkR), 0, 1);
this.params.eyeOpenR = 1 - this.params.blinkR;
} else if (params.eyeOpenR !== undefined) {
this.params.eyeOpenR = clamp(finiteOr(params.eyeOpenR, this.params.eyeOpenR), 0, 1);
this.params.blinkR = 1 - this.params.eyeOpenR;
}
if (params.mouthOpen !== undefined) {
this.params.mouthOpen = clamp(finiteOr(params.mouthOpen, this.params.mouthOpen), 0, 1);
}
if (params.blush !== undefined) {
this.params.blush = clamp(finiteOr(params.blush, this.params.blush), 0, 1);
}
if (params.starEye !== undefined) {
this.params.starEye = clamp(finiteOr(params.starEye, this.params.starEye), 0, 1);
}
if (params.breath !== undefined) {
this.params.breath = clamp(finiteOr(params.breath, this.params.breath), -2, 2);
}
if (typeof params.mouthState === "string" && params.mouthState) {
this.params.mouthState = params.mouthState;
}
if (typeof params.emotion === "string" && params.emotion) {
this.params.emotion = params.emotion;
}
return this.params;
}
applyPose(deltaAngles = {}, deltaTranslations = {}) {
this._resetToRestLocal();
if (deltaAngles && typeof deltaAngles === "object") {
for (const [name, delta] of Object.entries(deltaAngles)) {
const idx = this.boneIndexByName.get(name);
if (idx !== undefined && typeof delta === "number" && Number.isFinite(delta)) {
this.localRot[idx] += delta;
}
}
}
if (deltaTranslations && typeof deltaTranslations === "object") {
for (const [name, t] of Object.entries(deltaTranslations)) {
const idx = this.boneIndexByName.get(name);
if (idx === undefined || !t) continue;
if (Array.isArray(t)) {
this.localX[idx] += finiteOr(t[0], 0);
this.localY[idx] += finiteOr(t[1], 0);
} else if (typeof t === "object") {
this.localX[idx] += finiteOr(t.dx ?? t.x, 0);
this.localY[idx] += finiteOr(t.dy ?? t.y, 0);
}
}
}
const { headYaw, headPitch, bodyYaw } = this.params;
if (headYaw !== 0 || headPitch !== 0) {
this._addBoneDelta("neck", headYaw * 0.06, 0, headPitch * 2.0);
this._addBoneDelta("head", headYaw * 0.1, 0, headPitch * 4.5);
this._addBoneDelta("side_neck", headYaw * 0.05, 0, headPitch * 1.5);
this._addBoneDelta("side_head", headYaw * 0.09, 0, headPitch * 4.0);
}
if (bodyYaw !== 0) {
this._addBoneDelta("spine_upper", bodyYaw * 0.05, 0, 0);
this._addBoneDelta("hips", 0, bodyYaw * 5.0, 0);
this._addBoneDelta("side_spine", bodyYaw * 0.05, 0, 0);
}
this._dirty = true;
}
_addBoneDelta(name, dRot, dx, dy) {
const idx = this.boneIndexByName.get(name);
if (idx === undefined) return;
this.localRot[idx] += dRot;
this.localX[idx] += dx;
this.localY[idx] += dy;
}
solveWorldMatrices() {
this._solveInto(this.worldMatrices, this.worldRots);
for (let i = 0; i < this.boneCount; i++) {
const off = i * BONE_MATRIX_STRIDE;
mulAffine3x2(this.worldMatrices, off, this.invBindMatrices, off, this.skinMatrices, off);
}
this._dirty = false;
return this.worldMatrices;
}
getSkinMatrices3x2() {
if (this._dirty) {
this.solveWorldMatrices();
}
return this.skinMatrices;
}
getBoneWorldPos(name) {
const idx = this.boneIndexByName.get(name);
if (idx === undefined) return null;
if (this._dirty) {
this.solveWorldMatrices();
}
const off = idx * BONE_MATRIX_STRIDE;
return {
x: this.worldMatrices[off + 4],
y: this.worldMatrices[off + 5],
};
}
getBoneWorldRot(name) {
const idx = this.boneIndexByName.get(name);
if (idx === undefined) return 0;
if (this._dirty) {
this.solveWorldMatrices();
}
return this.worldRots[idx];
}
getSlotParallaxOffset(slotDef) {
const px = finiteOr(slotDef?.parallaxX, 0);
const py = finiteOr(slotDef?.parallaxY, 0);
const dx = cleanZero(px * this.params.headYaw * PARALLAX_RANGE_X);
const dy = cleanZero(py * this.params.headPitch * PARALLAX_RANGE_Y);
const compressFactor = px > 0 ? Math.min(px, 1.5) : 0;
const scaleX = cleanZero(
compressFactor > 0
? Math.max(0.75, 1 - Math.abs(this.params.headYaw) * 0.08 * compressFactor)
: 1,
);
return { dx, dy, scaleX };
}
}
return { BONE_MATRIX_STRIDE, SkeletonRuntime };
})();
const { BONE_MATRIX_STRIDE, SkeletonRuntime } = __mod_skeleton_js;
const __mod_physics_js = (() => {
const MAX_DT_SEC = 0.05;
const SUBSTEP_TARGET_SEC = 1 / 60;
const DEFAULT_MAX_ANGLE = 0.55;
const MOUSE_WIND_RADIUS = 180;
const TWO_SIGMA_SQ = 2 * MOUSE_WIND_RADIUS * MOUSE_WIND_RADIUS;
const FALLBACK_POS = { x: 560, y: 600 };
function clamp(value, min, max) {
if (!Number.isFinite(value)) return 0;
if (value < min) return min;
if (value > max) return max;
return value;
}
function finiteOr(value, fallback = 0) {
return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function cleanZero(value) {
return value === 0 ? 0 : value;
}
function defaultMaxAngleForBone(bone) {
if (bone.startsWith("hair_front") || bone.startsWith("hair_side") || bone.includes("skirt")) return 0.1;
if (bone.includes("hair") || bone.includes("cloak")) return 0.12;
if (bone.includes("ear")) return 0.24;
if (bone.includes("tail")) return 0.32;
return DEFAULT_MAX_ANGLE;
}
class SpringPhysics {
constructor(springDefs = []) {
const defs = Array.isArray(springDefs) ? springDefs : [];
this.defs = [];
this.states = [];
this.indexByBone = new Map();
this.intensity = 1.0;
this.time = 0;
for (let i = 0; i < defs.length; i++) {
const raw = defs[i];
if (!raw || typeof raw.bone !== "string" || !raw.bone) continue;
if (this.indexByBone.has(raw.bone)) continue;
const stiffness = Math.max(1, finiteOr(raw.stiffness, 120));
const damping = Math.max(0, finiteOr(raw.damping, 14));
const windScale = finiteOr(raw.windScale, 1.0);
const gravityScale = finiteOr(raw.gravityScale, 1.0);
const maxAngle = Math.max(0.05, finiteOr(raw.maxAngle, defaultMaxAngleForBone(raw.bone)));
const idx = this.defs.length;
this.defs.push({ bone: raw.bone, stiffness, damping, windScale, gravityScale, maxAngle });
this.states.push({
angle: 0,
velocity: 0,
phase: idx * 0.85,
});
this.indexByBone.set(raw.bone, idx);
}
}
setIntensity(scale) {
this.intensity = clamp(finiteOr(scale, 1.0), 0, 2);
if (this.intensity === 0) {
for (let i = 0; i < this.states.length; i++) {
this.states[i].angle = 0;
this.states[i].velocity = 0;
}
}
}
reset() {
this.time = 0;
for (let i = 0; i < this.states.length; i++) {
this.states[i].angle = 0;
this.states[i].velocity = 0;
}
}
getOffset(boneName) {
const idx = this.indexByBone.get(boneName);
if (idx === undefined) return 0;
const val = this.states[idx].angle * this.intensity;
return cleanZero(clamp(val, -this.defs[idx].maxAngle, this.defs[idx].maxAngle));
}
step(dt, skeleton, externalAccel = { ax: 0, ay: 0 }, mouseWindField = null) {
const out = {};
if (this.intensity === 0) {
for (let i = 0; i < this.defs.length; i++) {
out[this.defs[i].bone] = 0;
}
return out;
}
const clampedDt = clamp(finiteOr(dt, 0), 0, MAX_DT_SEC);
if (clampedDt <= 0) {
for (let i = 0; i < this.defs.length; i++) {
out[this.defs[i].bone] = this.getOffset(this.defs[i].bone);
}
return out;
}
const ax = finiteOr(externalAccel?.ax, 0);
const ay = finiteOr(externalAccel?.ay, 0);
const turnImpulseX = finiteOr(externalAccel?.turnImpulseX, 0);
const hasWind = Boolean(
mouseWindField &&
typeof mouseWindField.x === "number" &&
Number.isFinite(mouseWindField.x) &&
typeof mouseWindField.y === "number" &&
Number.isFinite(mouseWindField.y),
);
const windX = hasWind ? mouseWindField.x : 0;
const windY = hasWind ? mouseWindField.y : 0;
const windVx = hasWind ? clamp(finiteOr(mouseWindField.vx, 0), -12000, 12000) : 0;
const windVy = hasWind ? clamp(finiteOr(mouseWindField.vy, 0), -12000, 12000) : 0;
const substeps = Math.max(1, Math.ceil(clampedDt / SUBSTEP_TARGET_SEC));
const subDt = clampedDt / substeps;
for (let i = 0; i < this.defs.length; i++) {
const def = this.defs[i];
const st = this.states[i];
let pos = FALLBACK_POS;
if (skeleton && typeof skeleton.getBoneWorldPos === "function") {
const queried = skeleton.getBoneWorldPos(def.bone);
if (queried && Number.isFinite(queried.x) && Number.isFinite(queried.y)) {
pos = queried;
}
}
let windForce = 0;
if (hasWind) {
const dx = pos.x - windX;
const dy = pos.y - windY;
const falloff = Math.exp(-(dx * dx + dy * dy) / TWO_SIGMA_SQ);
windForce = def.windScale * falloff * (windVx * 0.025 + windVy * 0.008);
}
const inertiaForce =
(ax * 0.012 + turnImpulseX * 0.02) * def.windScale +
ay * 0.005 * def.gravityScale;
for (let s = 0; s < substeps; s++) {
const simTime = this.time + (s + 0.5) * subDt;
const breeze = def.windScale * 0.32 * Math.sin(simTime * 1.5 + st.phase);
const totalForce = windForce + inertiaForce + breeze;
const acc = -def.stiffness * st.angle - def.damping * st.velocity + totalForce;
st.velocity = clamp(finiteOr(st.velocity + acc * subDt, 0), -30, 30);
const nextAngle = finiteOr(st.angle + st.velocity * subDt, 0);
if (nextAngle > def.maxAngle) {
st.angle = def.maxAngle;
if (st.velocity > 0) st.velocity *= -0.25;
} else if (nextAngle < -def.maxAngle) {
st.angle = -def.maxAngle;
if (st.velocity < 0) st.velocity *= -0.25;
} else {
st.angle = nextAngle;
}
}
out[def.bone] = cleanZero(clamp(st.angle * this.intensity, -def.maxAngle, def.maxAngle));
}
this.time += clampedDt;
return out;
}
}
return { SpringPhysics };
})();
const { SpringPhysics } = __mod_physics_js;
const __mod_animator_js = (() => {
const ALL_CLIPS = Object.freeze([
"idle",
"working",
"reviewing",
"look",
"wave",
"waiting",
"fail",
"jump",
"move-left",
"move-right",
"emotion-cheerful",
"emotion-confused",
"emotion-exasperated",
"emotion-starry",
"emotion-shy",
"emotion-frightened",
"emotion-angry",
"emotion-serious",
"drag-dangle",
"sleep",
]);
const KEY_POSES = Object.freeze([
"akimbo",
"arms_crossed",
"hands_up",
"facepalm",
"visor_look",
"chest_fist",
"hands_clasp",
"fright_raise",
"hold_tablet",
"chin_rest",
"wave_hi",
"shy_cover",
]);
const HYBRID_VIDEO_CLIPS = Object.freeze([
"jump",
"move-left",
"move-right",
"emotion-angry",
"emotion-serious",
]);
const HYBRID_VIDEO_SET = new Set(HYBRID_VIDEO_CLIPS);
const FACE_OCCLUDING_KEY_POSES = new Set(["facepalm", "chin_rest", "shy_cover"]);
const DEFAULT_CROSSFADE_SEC = 0.22;
const TURN_DURATION_SEC = 0.14;
const TURN_MIDPOINT_SEC = 0.07;
const TURN_MIN_SCALE_X = 0.72;
const BLINK_DURATION_SEC = 0.14;
const VIDEO_CROSSFADE_MS = 90;
const ARM_DAMPED_BONES = [
"upper_arm_L",
"forearm_L",
"hand_L",
"upper_arm_R",
"forearm_R",
"hand_R",
];
function clamp(value, min, max) {
if (!Number.isFinite(value)) return min;
if (value < min) return min;
if (value > max) return max;
return value;
}
function finiteOr(value, fallback = 0) {
return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function lerp(a, b, t) {
return a + (b - a) * t;
}
function smoothstep01(t) {
const x = clamp(t, 0, 1);
return x * x * (3 - 2 * x);
}
function createPoseEval(
bones = {},
translations = {},
params = {},
) {
return { bones, translations, params };
}
function sampleKeyframes(keyframes, normT, loop) {
const count = keyframes.length;
if (count === 0) return createPoseEval();
if (count === 1) return keyframes[0];
const t = loop ? ((normT % 1) + 1) % 1 : clamp(normT, 0, 1);
let k0 = keyframes[0];
let k1 = keyframes[count - 1];
let localT = 0;
for (let i = 0; i < count - 1; i++) {
const a = keyframes[i];
const b = keyframes[i + 1];
if (t >= a.t && t <= b.t) {
k0 = a;
k1 = b;
const span = b.t - a.t;
localT = span > 1e-6 ? smoothstep01((t - a.t) / span) : 0;
break;
}
}
const bones = {};
const b0 = k0.bones || {};
const b1 = k1.bones || {};
for (const name of new Set([...Object.keys(b0), ...Object.keys(b1)])) {
bones[name] = lerp(finiteOr(b0[name], 0), finiteOr(b1[name], 0), localT);
}
const translations = {};
const t0 = k0.translations || {};
const t1 = k1.translations || {};
for (const name of new Set([...Object.keys(t0), ...Object.keys(t1)])) {
const p0 = t0[name] || { dx: 0, dy: 0 };
const p1 = t1[name] || { dx: 0, dy: 0 };
translations[name] = {
dx: lerp(finiteOr(p0.dx, 0), finiteOr(p1.dx, 0), localT),
dy: lerp(finiteOr(p0.dy, 0), finiteOr(p1.dy, 0), localT),
};
}
const params = {};
const p0 = k0.params || {};
const p1 = k1.params || {};
for (const key of new Set([...Object.keys(p0), ...Object.keys(p1)])) {
const v0 = p0[key];
const v1 = p1[key];
if (typeof v0 === "number" || typeof v1 === "number") {
params[key] = lerp(finiteOr(v0, 0), finiteOr(v1, 0), localT);
} else {
params[key] = localT < 0.5 ? (v0 ?? v1) : (v1 ?? v0);
}
}
return createPoseEval(bones, translations, params);
}
function makeTrack(duration, loop, meta, keyframes) {
return {
duration,
loop,
targetView: meta.targetView || "front",
flipX: Boolean(meta.flipX),
armPose: meta.armPose || "idle",
keyPose: meta.keyPose || "default",
particleEffect: meta.particleEffect ?? null,
emotion: meta.emotion || "neutral",
keyframes,
};
}
function makeSideWalkTrack(flipX) {
const headYaw = flipX ? 0.35 : -0.35;
return makeTrack(
0.8,
true,
{ targetView: "side", flipX, keyPose: "default", armPose: "idle", emotion: "neutral" },
[
{
t: 0.0,
bones: { side_leg_near: 0.16, side_leg_far: -0.14, side_arm_near: -0.14, side_arm_far: 0.14, side_spine: -0.025 },
translations: { side_hips: { dx: 0, dy: -3 } },
params: { headYaw, mouthState: "idle" },
},
{
t: 0.25,
bones: { side_leg_near: 0.0, side_leg_far: 0.0, side_arm_near: 0.0, side_arm_far: 0.0, side_spine: -0.04 },
translations: { side_hips: { dx: 0, dy: -7 } },
params: { headYaw, mouthState: "idle" },
},
{
t: 0.5,
bones: { side_leg_near: -0.14, side_leg_far: 0.16, side_arm_near: 0.14, side_arm_far: -0.14, side_spine: -0.025 },
translations: { side_hips: { dx: 0, dy: -3 } },
params: { headYaw, mouthState: "idle" },
},
{
t: 0.75,
bones: { side_leg_near: 0.0, side_leg_far: 0.0, side_arm_near: 0.0, side_arm_far: 0.0, side_spine: -0.04 },
translations: { side_hips: { dx: 0, dy: -7 } },
params: { headYaw, mouthState: "idle" },
},
{
t: 1.0,
bones: { side_leg_near: 0.16, side_leg_far: -0.14, side_arm_near: -0.14, side_arm_far: 0.14, side_spine: -0.025 },
translations: { side_hips: { dx: 0, dy: -3 } },
params: { headYaw, mouthState: "idle" },
},
],
);
}
const CLIP_DEFS = {
idle: makeTrack(2.8, true, { keyPose: "default", armPose: "idle", emotion: "neutral" }, [
{ t: 0.0, bones: { spine_upper: -0.008, head: 0.014, upper_arm_L: 0.015, upper_arm_R: -0.015 }, params: { mouthState: "idle" } },
{ t: 0.5, bones: { spine_upper: 0.012, head: -0.018, upper_arm_L: 0.025, upper_arm_R: -0.025 }, params: { mouthState: "idle" } },
{ t: 1.0, bones: { spine_upper: -0.008, head: 0.014, upper_arm_L: 0.015, upper_arm_R: -0.015 }, params: { mouthState: "idle" } },
]),
working: makeTrack(
1.2,
true,
{ keyPose: "hold_tablet", armPose: "type", particleEffect: "code_spark", emotion: "focused" },
[
{
t: 0.0,
bones: { spine_upper: 0.03, head: 0.04, upper_arm_L: -0.18, forearm_L: -0.36, upper_arm_R: 0.16, forearm_R: 0.34 },
params: { headPitch: 0.22, mouthState: "cat" },
},
{
t: 0.5,
bones: { spine_upper: 0.045, head: 0.06, upper_arm_L: -0.15, forearm_L: -0.3, upper_arm_R: 0.2, forearm_R: 0.4 },
params: { headPitch: 0.26, mouthState: "cat" },
},
{
t: 1.0,
bones: { spine_upper: 0.03, head: 0.04, upper_arm_L: -0.18, forearm_L: -0.36, upper_arm_R: 0.16, forearm_R: 0.34 },
params: { headPitch: 0.22, mouthState: "cat" },
},
],
),
reviewing: makeTrack(
2.4,
true,
{ keyPose: "chin_rest", armPose: "chin", emotion: "curious" },
[
{
t: 0.0,
bones: { neck: -0.01, head: -0.02, upper_arm_R: 0.24, forearm_R: 0.38, upper_arm_L: 0.04 },
params: { headYaw: -0.12, headPitch: -0.05, mouthState: "idle" },
},
{
t: 0.5,
bones: { neck: -0.015, head: -0.03, upper_arm_R: 0.28, forearm_R: 0.41, upper_arm_L: 0.06 },
params: { headYaw: -0.16, headPitch: -0.08, mouthState: "cat" },
},
{
t: 1.0,
bones: { neck: -0.01, head: -0.02, upper_arm_R: 0.24, forearm_R: 0.38, upper_arm_L: 0.04 },
params: { headYaw: -0.12, headPitch: -0.05, mouthState: "idle" },
},
],
),
look: makeTrack(
1.8,
false,
{ keyPose: "visor_look", armPose: "idle", emotion: "curious" },
[
{ t: 0.0, bones: { neck: 0.0, head: 0.0, upper_arm_R: 0.26, forearm_R: 0.36 }, params: { headYaw: 0.0, eyeX: 0.0, mouthState: "idle" } },
{ t: 0.35, bones: { neck: -0.04, head: -0.08, upper_arm_R: 0.34, forearm_R: 0.41 }, params: { headYaw: -0.58, eyeX: -0.7, mouthState: "open", mouthOpen: 0.2 } },
{ t: 0.75, bones: { neck: 0.04, head: 0.08, upper_arm_R: 0.32, forearm_R: 0.38 }, params: { headYaw: 0.58, eyeX: 0.7, mouthState: "idle", mouthOpen: 0.0 } },
{ t: 1.0, bones: { neck: 0.0, head: 0.0, upper_arm_R: 0.08, forearm_R: 0.12 }, params: { headYaw: 0.0, eyeX: 0.0, mouthState: "idle" } },
],
),
wave: makeTrack(
1.6,
false,
{ keyPose: "wave_hi", armPose: "wave", particleEffect: "sparkle", emotion: "happy" },
[
{ t: 0.0, bones: { head: -0.04, upper_arm_R: -0.34, forearm_R: 0.12 }, params: { mouthState: "happy", mouthOpen: 0.4 } },
{ t: 0.25, bones: { head: -0.07, upper_arm_R: -0.44, forearm_R: 0.26, hand_R: 0.16 }, params: { mouthState: "happy", mouthOpen: 0.55 } },
{ t: 0.55, bones: { head: -0.03, upper_arm_R: -0.44, forearm_R: -0.22, hand_R: -0.16 }, params: { mouthState: "happy", mouthOpen: 0.5 } },
{ t: 0.82, bones: { head: -0.06, upper_arm_R: -0.4, forearm_R: 0.22, hand_R: 0.14 }, params: { mouthState: "happy", mouthOpen: 0.4 } },
{ t: 1.0, bones: { head: 0.0, upper_arm_R: -0.06, forearm_R: 0.0, hand_R: 0.0 }, params: { mouthState: "idle", mouthOpen: 0.0 } },
],
),
waiting: makeTrack(
2.6,
true,
{ keyPose: "chest_fist", armPose: "idle", emotion: "patient" },
[
{ t: 0.0, bones: { spine_lower: -0.03, head: -0.04, upper_arm_L: -0.18, forearm_L: -0.36, upper_arm_R: 0.18, forearm_R: 0.36 }, params: { headYaw: -0.15, mouthState: "idle" } },
{ t: 0.5, bones: { spine_lower: 0.03, head: 0.04, upper_arm_L: -0.2, forearm_L: -0.4, upper_arm_R: 0.2, forearm_R: 0.4 }, params: { headYaw: 0.15, mouthState: "cat" } },
{ t: 1.0, bones: { spine_lower: -0.03, head: -0.04, upper_arm_L: -0.18, forearm_L: -0.36, upper_arm_R: 0.18, forearm_R: 0.36 }, params: { headYaw: -0.15, mouthState: "idle" } },
],
),
fail: makeTrack(
1.8,
false,
{ keyPose: "default", armPose: "idle", particleEffect: "sweat", emotion: "sad" },
[
{ t: 0.0, bones: { spine_upper: 0.0, head: 0.0 }, params: { headPitch: 0.0, mouthState: "pout" } },
{ t: 0.35, bones: { spine_upper: 0.12, neck: 0.1, head: 0.18, shoulder_L: -0.08, shoulder_R: 0.08 }, translations: { hips: { dx: 0, dy: 14 } }, params: { headPitch: 0.65, blinkL: 0.65, blinkR: 0.65, mouthState: "pout" } },
{ t: 0.75, bones: { spine_upper: 0.14, neck: 0.12, head: 0.2 }, translations: { hips: { dx: 0, dy: 16 } }, params: { headPitch: 0.7, blinkL: 0.7, blinkR: 0.7, mouthState: "pout" } },
{ t: 1.0, bones: { spine_upper: 0.04, neck: 0.02, head: 0.04 }, translations: { hips: { dx: 0, dy: 0 } }, params: { headPitch: 0.2, blinkL: 0.0, blinkR: 0.0, mouthState: "idle" } },
],
),
jump: makeTrack(
1.3,
false,
{ keyPose: "hands_up", armPose: "idle", particleEffect: "sparkle", emotion: "happy" },
[
{ t: 0.0, bones: { spine_upper: 0.04, thigh_L: 0.08, calf_L: -0.14, thigh_R: -0.08, calf_R: 0.14, upper_arm_L: 0.16, forearm_L: -0.1, upper_arm_R: -0.16, forearm_R: 0.1 }, translations: { hips: { dx: 0, dy: 14 } }, params: { headPitch: 0.12, mouthState: "happy" } },
{ t: 0.35, bones: { spine_upper: -0.04, thigh_L: -0.06, calf_L: 0.12, thigh_R: 0.06, calf_R: -0.12, upper_arm_L: 0.42, forearm_L: -0.16, upper_arm_R: -0.42, forearm_R: 0.16 }, translations: { hips: { dx: 0, dy: -58 } }, params: { headPitch: -0.2, mouthState: "open", mouthOpen: 0.6 } },
{ t: 0.72, bones: { spine_upper: 0.03, thigh_L: 0.07, calf_L: -0.12, thigh_R: -0.07, calf_R: 0.12, upper_arm_L: 0.2, forearm_L: -0.08, upper_arm_R: -0.2, forearm_R: 0.08 }, translations: { hips: { dx: 0, dy: 10 } }, params: { headPitch: 0.08, mouthState: "happy", mouthOpen: 0.2 } },
{ t: 1.0, bones: { spine_upper: 0.0, thigh_L: 0.0, calf_L: 0.0, thigh_R: 0.0, calf_R: 0.0, upper_arm_L: 0.0, forearm_L: 0.0, upper_arm_R: 0.0, forearm_R: 0.0 }, translations: { hips: { dx: 0, dy: 0 } }, params: { headPitch: 0.0, mouthState: "idle", mouthOpen: 0.0 } },
],
),
"move-left": makeSideWalkTrack(false),
"move-right": makeSideWalkTrack(true),
"emotion-cheerful": makeTrack(
1.8,
false,
{ keyPose: "hands_up", armPose: "idle", particleEffect: "sparkle", emotion: "cheerful" },
[
{ t: 0.0, bones: { head: -0.05, upper_arm_L: 0.38, forearm_L: -0.15, upper_arm_R: -0.38, forearm_R: 0.15 }, params: { blush: 0.35, blinkL: 0.55, blinkR: 0.55, mouthState: "happy", mouthOpen: 0.65 } },
{ t: 0.45, bones: { head: 0.05, upper_arm_L: 0.46, forearm_L: -0.2, upper_arm_R: -0.46, forearm_R: 0.2 }, translations: { hips: { dx: 0, dy: -12 } }, params: { blush: 0.45, blinkL: 0.65, blinkR: 0.65, mouthState: "happy", mouthOpen: 0.7 } },
{ t: 1.0, bones: { head: 0.0, upper_arm_L: 0.12, forearm_L: 0.0, upper_arm_R: -0.12, forearm_R: 0.0 }, translations: { hips: { dx: 0, dy: 0 } }, params: { blush: 0.15, blinkL: 0.0, blinkR: 0.0, mouthState: "idle", mouthOpen: 0.0 } },
],
),
"emotion-confused": makeTrack(
1.8,
false,
{ keyPose: "chin_rest", armPose: "chin", particleEffect: "question", emotion: "confused" },
[
{ t: 0.0, bones: { neck: 0.01, head: 0.02, upper_arm_R: 0.25, forearm_R: 0.38 }, params: { headYaw: 0.12, headPitch: -0.05, mouthState: "cat" } },
{ t: 0.5, bones: { neck: 0.015, head: 0.03, upper_arm_R: 0.28, forearm_R: 0.41 }, params: { headYaw: 0.16, headPitch: -0.08, eyeX: 0.3, eyeY: -0.3, mouthState: "pout" } },
{ t: 1.0, bones: { neck: 0.0, head: 0.01, upper_arm_R: 0.04, forearm_R: 0.08 }, params: { headYaw: 0.0, headPitch: 0.0, eyeX: 0.0, eyeY: 0.0, mouthState: "idle" } },
],
),
"emotion-exasperated": makeTrack(
1.8,
false,
{ keyPose: "facepalm", armPose: "idle", particleEffect: "sweat", emotion: "exasperated" },
[
{ t: 0.0, bones: { head: 0.015, upper_arm_R: 0.32, forearm_R: 0.38 }, params: { headPitch: 0.04, mouthState: "pout" } },
{ t: 0.45, bones: { spine_upper: 0.04, head: 0.03, upper_arm_R: 0.38, forearm_R: 0.41 }, params: { headPitch: 0.08, blinkL: 0.85, blinkR: 0.85, mouthState: "pout" } },
{ t: 1.0, bones: { spine_upper: 0.0, head: 0.0, upper_arm_R: 0.05, forearm_R: 0.08 }, params: { headPitch: 0.0, blinkL: 0.0, blinkR: 0.0, mouthState: "idle" } },
],
),
"emotion-starry": makeTrack(
2.0,
false,
{ keyPose: "hands_clasp", armPose: "idle", particleEffect: "star", emotion: "starry" },
[
{ t: 0.0, bones: { head: -0.04, upper_arm_L: -0.24, forearm_L: -0.36, upper_arm_R: 0.24, forearm_R: 0.36 }, params: { starEye: 1.0, blush: 0.4, mouthState: "open", mouthOpen: 0.55 } },
{ t: 0.5, bones: { spine_upper: -0.04, head: -0.06, upper_arm_L: -0.28, forearm_L: -0.41, upper_arm_R: 0.28, forearm_R: 0.41 }, params: { starEye: 1.0, blush: 0.5, headPitch: -0.25, mouthState: "happy", mouthOpen: 0.6 } },
{ t: 1.0, bones: { spine_upper: 0.0, head: 0.0, upper_arm_L: 0.0, forearm_L: 0.0, upper_arm_R: 0.0, forearm_R: 0.0 }, params: { starEye: 0.2, blush: 0.1, headPitch: 0.0, mouthState: "idle", mouthOpen: 0.0 } },
],
),
"emotion-shy": makeTrack(
2.0,
false,
{ keyPose: "shy_cover", armPose: "shy", particleEffect: "heart", emotion: "shy" },
[
{ t: 0.0, bones: { neck: 0.01, head: 0.02, upper_arm_L: -0.28, forearm_L: -0.38, upper_arm_R: 0.28, forearm_R: 0.38 }, params: { blush: 0.85, headYaw: -0.14, headPitch: 0.05, eyeX: 0.45, mouthState: "cat" } },
{ t: 0.5, bones: { neck: 0.015, head: 0.03, upper_arm_L: -0.32, forearm_L: -0.41, upper_arm_R: 0.32, forearm_R: 0.41 }, params: { blush: 1.0, headYaw: -0.18, headPitch: 0.08, eyeX: 0.6, eyeY: 0.15, mouthState: "pout" } },
{ t: 1.0, bones: { neck: 0.0, head: 0.01, upper_arm_L: -0.04, forearm_L: -0.08, upper_arm_R: 0.04, forearm_R: 0.08 }, params: { blush: 0.3, headYaw: 0.0, headPitch: 0.0, eyeX: 0.0, eyeY: 0.0, mouthState: "idle" } },
],
),
"emotion-frightened": makeTrack(
1.6,
false,
{ keyPose: "fright_raise", armPose: "idle", particleEffect: "shock", emotion: "frightened" },
[
{ t: 0.0, bones: { spine_upper: -0.04, upper_arm_L: 0.36, forearm_L: 0.32, upper_arm_R: -0.36, forearm_R: -0.32 }, translations: { hips: { dx: 0, dy: -10 } }, params: { mouthState: "open", mouthOpen: 0.85 } },
{ t: 0.3, bones: { spine_upper: -0.06, head: -0.04, upper_arm_L: 0.45, forearm_L: 0.38, upper_arm_R: -0.45, forearm_R: -0.38 }, translations: { hips: { dx: -4, dy: -6 } }, params: { mouthState: "open", mouthOpen: 0.9 } },
{ t: 0.6, bones: { spine_upper: -0.04, head: 0.04, upper_arm_L: 0.4, forearm_L: 0.34, upper_arm_R: -0.4, forearm_R: -0.34 }, translations: { hips: { dx: 4, dy: -3 } }, params: { mouthState: "open", mouthOpen: 0.7 } },
{ t: 1.0, bones: { spine_upper: 0.0, head: 0.0, upper_arm_L: 0.0, forearm_L: 0.0, upper_arm_R: 0.0, forearm_R: 0.0 }, translations: { hips: { dx: 0, dy: 0 } }, params: { mouthState: "idle", mouthOpen: 0.0 } },
],
),
"emotion-angry": makeTrack(
1.8,
false,
{ keyPose: "akimbo", armPose: "idle", particleEffect: "anger", emotion: "angry" },
[
{ t: 0.0, bones: { spine_upper: 0.02, head: 0.04, upper_arm_L: 0.15, forearm_L: -0.38, upper_arm_R: -0.15, forearm_R: 0.38 }, params: { headPitch: 0.2, blush: 0.45, mouthState: "pout" } },
{ t: 0.5, bones: { spine_upper: 0.03, head: 0.07, upper_arm_L: 0.17, forearm_L: -0.41, upper_arm_R: -0.17, forearm_R: 0.41 }, params: { headPitch: 0.28, blush: 0.55, mouthState: "pout", mouthOpen: 0.35 } },
{ t: 1.0, bones: { spine_upper: 0.0, head: 0.0, upper_arm_L: 0.0, forearm_L: 0.0, upper_arm_R: 0.0, forearm_R: 0.0 }, params: { headPitch: 0.0, blush: 0.1, mouthState: "idle", mouthOpen: 0.0 } },
],
),
"emotion-serious": makeTrack(
2.0,
false,
{ keyPose: "arms_crossed", armPose: "idle", emotion: "serious" },
[
{ t: 0.0, bones: { neck: 0.02, head: 0.03, upper_arm_L: -0.24, forearm_L: -0.38, upper_arm_R: 0.24, forearm_R: 0.38 }, params: { headPitch: 0.15, mouthState: "idle" } },
{ t: 0.5, bones: { neck: 0.03, head: 0.05, upper_arm_L: -0.26, forearm_L: -0.41, upper_arm_R: 0.26, forearm_R: 0.41 }, params: { headPitch: 0.2, blinkL: 0.2, blinkR: 0.2, mouthState: "idle" } },
{ t: 1.0, bones: { neck: 0.0, head: 0.0, upper_arm_L: 0.0, forearm_L: 0.0, upper_arm_R: 0.0, forearm_R: 0.0 }, params: { headPitch: 0.0, blinkL: 0.0, blinkR: 0.0, mouthState: "idle" } },
],
),
"drag-dangle": makeTrack(
0.9,
true,
{ keyPose: "default", armPose: "idle", particleEffect: "shock", emotion: "flustered" },
[
{
t: 0.0,
bones: { hips: -0.045, thigh_L: 0.12, calf_L: -0.14, thigh_R: -0.09, calf_R: 0.08, upper_arm_L: 0.3, forearm_L: 0.14, upper_arm_R: -0.3, forearm_R: -0.14 },
params: { blush: 0.45, mouthState: "open", mouthOpen: 0.5 },
},
{
t: 0.5,
bones: { hips: 0.045, thigh_L: -0.09, calf_L: 0.08, thigh_R: 0.12, calf_R: -0.14, upper_arm_L: 0.38, forearm_L: 0.18, upper_arm_R: -0.38, forearm_R: -0.18 },
params: { blush: 0.45, mouthState: "pout", mouthOpen: 0.3 },
},
{
t: 1.0,
bones: { hips: -0.045, thigh_L: 0.12, calf_L: -0.14, thigh_R: -0.09, calf_R: 0.08, upper_arm_L: 0.3, forearm_L: 0.14, upper_arm_R: -0.3, forearm_R: -0.14 },
params: { blush: 0.45, mouthState: "open", mouthOpen: 0.5 },
},
],
),
sleep: makeTrack(
3.4,
true,
{ keyPose: "default", armPose: "idle", particleEffect: "zzz", emotion: "sleepy" },
[
{ t: 0.0, bones: { spine_upper: 0.05, neck: 0.06, head: 0.14 }, params: { headPitch: 0.45, blinkL: 1.0, blinkR: 1.0, mouthState: "idle", mouthOpen: 0.1 } },
{ t: 0.5, bones: { spine_upper: 0.08, neck: 0.08, head: 0.19 }, params: { headPitch: 0.55, blinkL: 1.0, blinkR: 1.0, mouthState: "open", mouthOpen: 0.25 } },
{ t: 1.0, bones: { spine_upper: 0.05, neck: 0.06, head: 0.14 }, params: { headPitch: 0.45, blinkL: 1.0, blinkR: 1.0, mouthState: "idle", mouthOpen: 0.1 } },
],
),
};
function isVideoEntryAvailable(entry) {
if (!entry) return false;
if (entry === true) return true;
if (typeof entry === "string") return entry.trim().length > 0;
if (typeof entry === "object") {
if (typeof entry.path === "string" && entry.path.trim().length > 0) return true;
if (typeof entry.mirrorOf === "string" && entry.mirrorOf.trim().length > 0) return true;
if (entry.available === true) return true;
}
return false;
}
function isStandaloneVideoEntry(entry) {
if (!entry) return false;
if (entry === true) return true;
if (typeof entry === "string") return entry.trim().length > 0;
if (typeof entry === "object") {
if (typeof entry.mirrorOf === "string" && entry.mirrorOf.trim().length > 0) return false;
if (typeof entry.path === "string" && entry.path.trim().length > 0) return true;
if (entry.available === true) return true;
}
return false;
}
function cloneTranslations(translations) {
const copy = {};
if (!translations || typeof translations !== "object") return copy;
for (const [name, tr] of Object.entries(translations)) {
copy[name] = {
dx: finiteOr(tr?.dx, 0),
dy: finiteOr(tr?.dy, 0),
};
}
return copy;
}
const NUMERIC_BASE_PARAM_KEYS = [
"headYaw",
"headPitch",
"bodyYaw",
"eyeX",
"eyeY",
"blinkL",
"blinkR",
"mouthOpen",
"blush",
"starEye",
];
function blendBaseParams(prevParams, currParams, blend) {
const out = {};
for (const key of NUMERIC_BASE_PARAM_KEYS) {
const a = finiteOr(prevParams?.[key], 0);
const b = finiteOr(currParams?.[key], 0);
out[key] = blend < 1 ? lerp(a, b, blend) : b;
}
out.mouthState =
blend < 0.5 && prevParams?.mouthState
? prevParams.mouthState
: currParams?.mouthState || "idle";
return out;
}
class BuddyAnimator {
constructor() {
this.engineMode = "hybrid";
this.clipEngines = {};
this.availableVideos = {};
this.availableKeyPoses = {};
this.currentClip = "idle";
this.loop = true;
this.onComplete = null;
this._completedFired = false;
this.clipElapsed = 0;
this.totalTime = 0;
this.fadeElapsed = DEFAULT_CROSSFADE_SEC;
this.fadeDuration = DEFAULT_CROSSFADE_SEC;
this._hasActiveClip = false;
this._prevSnapshot = null;
this.view = "front";
this.flipX = false;
this._targetView = "front";
this._targetFlipX = false;
this._turnActive = false;
this._turnElapsed = 0;
this._turnFromView = "front";
this._turnFromFlipX = false;
this._turnDir = 0;
this._blinkTimer = 0;
this._nextBlinkInterval = 3.2;
this._blinkActive = false;
this._blinkElapsed = 0;
this._gazeX = 0;
this._gazeY = 0;
this._lastBasePose = null;
}
setEngineConfig(config = {}) {
const mode = config?.engineMode;
this.engineMode =
mode === "rig25d" || mode === "video" || mode === "hybrid" ? mode : "hybrid";
this.clipEngines =
config?.clipEngines && typeof config.clipEngines === "object"
? { ...config.clipEngines }
: {};
this.availableVideos =
config?.availableVideos && typeof config.availableVideos === "object"
? { ...config.availableVideos }
: {};
this.availableKeyPoses =
config?.availableKeyPoses && typeof config.availableKeyPoses === "object"
? { ...config.availableKeyPoses }
: {};
}
_hasKeyPoseAsset(kpName) {
if (!kpName || kpName === "default") return false;
const entry = this.availableKeyPoses?.[kpName];
return Boolean(entry && (entry === true || entry.path || entry.atlas || entry.diffBbox));
}
_resolveEngineRouting(clipName) {
if (this.engineMode === "video") {
return {
renderMode: "legacy-video",
videoClip: clipName,
videoMirrorX: false,
videoCrossfadeMs: VIDEO_CROSSFADE_MS,
};
}
if (this.engineMode === "rig25d") {
return {
renderMode: "rig25d",
videoClip: null,
videoMirrorX: false,
videoCrossfadeMs: VIDEO_CROSSFADE_MS,
};
}
if (HYBRID_VIDEO_SET.has(clipName) && this.clipEngines[clipName] !== "rig25d") {
if (clipName === "move-right") {
const rightEntry = this.availableVideos["move-right"];
const leftEntry = this.availableVideos["move-left"];
const explicitlyDisabled = rightEntry === false || rightEntry === null;
if (!explicitlyDisabled) {
if (isStandaloneVideoEntry(rightEntry)) {
return {
renderMode: "video",
videoClip: "move-right",
videoMirrorX: false,
videoCrossfadeMs: VIDEO_CROSSFADE_MS,
};
}
const wantsMirror =
rightEntry === undefined || rightEntry?.mirrorOf === "move-left";
if (wantsMirror && isVideoEntryAvailable(leftEntry)) {
return {
renderMode: "video",
videoClip: "move-left",
videoMirrorX: true,
videoCrossfadeMs: VIDEO_CROSSFADE_MS,
};
}
}
} else if (isVideoEntryAvailable(this.availableVideos[clipName])) {
return {
renderMode: "video",
videoClip: clipName,
videoMirrorX: false,
videoCrossfadeMs: VIDEO_CROSSFADE_MS,
};
}
}
return {
renderMode: "rig25d",
videoClip: null,
videoMirrorX: false,
videoCrossfadeMs: VIDEO_CROSSFADE_MS,
};
}
play(clipName, opts = {}) {
const resolvedName = CLIP_DEFS[clipName] ? clipName : "idle";
const def = CLIP_DEFS[resolvedName];
if (this._hasActiveClip && this._lastBasePose) {
this._prevSnapshot = {
boneDeltas: { ...this._lastBasePose.boneDeltas },
boneTranslations: cloneTranslations(this._lastBasePose.boneTranslations),
params: { ...this._lastBasePose.params },
keyPose: this._lastBasePose.keyPose,
keyPoseWeight: this._lastBasePose.keyPoseWeight,
};
const cfSec =
typeof opts.crossfadeMs === "number" && Number.isFinite(opts.crossfadeMs)
? clamp(opts.crossfadeMs / 1000, 0, 0.6)
: DEFAULT_CROSSFADE_SEC;
this.fadeDuration = cfSec;
this.fadeElapsed = 0;
} else {
this._prevSnapshot = null;
this.fadeDuration = 0;
this.fadeElapsed = 0;
}
this.currentClip = resolvedName;
this.loop = typeof opts.loop === "boolean" ? opts.loop : def.loop;
this.onComplete = typeof opts.onComplete === "function" ? opts.onComplete : null;
this._completedFired = false;
this.clipElapsed = 0;
this._hasActiveClip = true;
const routing = this._resolveEngineRouting(resolvedName);
const nextView = routing.renderMode === "rig25d" ? def.targetView : "front";
const nextFlipX = routing.renderMode === "rig25d" ? def.flipX : false;
if (nextView !== this._targetView || nextFlipX !== this._targetFlipX) {
this._turnFromView = this.view;
this._turnFromFlipX = this.flipX;
this._targetView = nextView;
this._targetFlipX = nextFlipX;
this._turnActive = true;
this._turnElapsed = 0;
if (resolvedName === "move-right") {
this._turnDir = 1;
} else if (resolvedName === "move-left") {
this._turnDir = -1;
} else {
this._turnDir = this._turnFromFlipX ? -1 : 1;
}
}
}
_updateBlink(dt) {
if (this._blinkActive) {
this._blinkElapsed += dt;
if (this._blinkElapsed >= BLINK_DURATION_SEC) {
this._blinkActive = false;
this._blinkElapsed = 0;
this._blinkTimer = 0;
this._nextBlinkInterval = 2.5 + Math.random() * 3.0;
return 0;
}
const p = this._blinkElapsed / BLINK_DURATION_SEC;
if (p < 0.42) return clamp(p / 0.42, 0, 1);
if (p < 0.58) return 1;
return clamp(1 - (p - 0.58) / 0.42, 0, 1);
}
this._blinkTimer += dt;
if (this._blinkTimer >= this._nextBlinkInterval) {
this._blinkActive = true;
this._blinkElapsed = 0;
}
return 0;
}
_updateTurn(dt) {
if (!this._turnActive) {
return {
view: this.view,
flipX: this.flipX,
scaleX: 1,
alphaFront: this.view === "front" ? 1 : 0,
alphaSide: this.view === "side" ? 1 : 0,
turnImpulseX: 0,
turnHeadYaw: 0,
};
}
this._turnElapsed += dt;
const t = this._turnElapsed;
if (t >= TURN_DURATION_SEC) {
this._turnActive = false;
this._turnElapsed = TURN_DURATION_SEC;
this.view = this._targetView;
this.flipX = this._targetFlipX;
return {
view: this.view,
flipX: this.flipX,
scaleX: 1,
alphaFront: this.view === "front" ? 1 : 0,
alphaSide: this.view === "side" ? 1 : 0,
turnImpulseX: 0,
turnHeadYaw: 0,
};
}
let scaleX;
if (t < TURN_MIDPOINT_SEC) {
this.view = this._turnFromView;
this.flipX = this._turnFromFlipX;
const u = t / TURN_MIDPOINT_SEC;
scaleX = lerp(1.0, TURN_MIN_SCALE_X, u);
} else {
this.view = this._targetView;
this.flipX = this._targetFlipX;
const u = (t - TURN_MIDPOINT_SEC) / (TURN_DURATION_SEC - TURN_MIDPOINT_SEC);
scaleX = lerp(TURN_MIN_SCALE_X, 1.0, u);
}
const phase = (Math.PI * t) / TURN_DURATION_SEC;
const turnImpulseX = this._turnDir * 720 * Math.sin(phase);
const turnHeadYaw = t < TURN_MIDPOINT_SEC ? this._turnDir * 0.85 * (t / TURN_MIDPOINT_SEC) : 0;
return {
view: this.view,
flipX: this.flipX,
scaleX,
alphaFront: this.view === "front" ? 1 : 0,
alphaSide: this.view === "side" ? 1 : 0,
turnImpulseX,
turnHeadYaw,
};
}
update(dt, state = {}) {
const safeDt = typeof dt === "number" && Number.isFinite(dt) && dt > 0 ? dt : 0;
this.totalTime += safeDt;
this.clipElapsed += safeDt;
const def = CLIP_DEFS[this.currentClip] || CLIP_DEFS.idle;
const routing = this._resolveEngineRouting(this.currentClip);
const normT = def.duration > 0 ? this.clipElapsed / def.duration : 1;
const sampled = sampleKeyframes(def.keyframes, normT, this.loop);
let pendingComplete = null;
if (!this.loop && this.clipElapsed >= def.duration && !this._completedFired) {
this._completedFired = true;
pendingComplete = this.onComplete;
}
const targetKpWeight = def.keyPose !== "default" ? 1 : 0;
this.fadeElapsed += safeDt;
const fadeT =
this.fadeDuration > 1e-6 ? clamp(this.fadeElapsed / this.fadeDuration, 0, 1) : 1;
const blend = smoothstep01(fadeT);
const baseBoneDeltas = {};
const baseBoneTranslations = {};
const prevBones = this._prevSnapshot?.boneDeltas || {};
const prevTrans = this._prevSnapshot?.boneTranslations || {};
const prevParams = this._prevSnapshot?.params || {};
if (blend < 1 && this._prevSnapshot) {
for (const name of new Set([...Object.keys(prevBones), ...Object.keys(sampled.bones)])) {
baseBoneDeltas[name] = lerp(finiteOr(prevBones[name], 0), finiteOr(sampled.bones[name], 0), blend);
}
for (const name of new Set([...Object.keys(prevTrans), ...Object.keys(sampled.translations)])) {
const p0 = prevTrans[name] || { dx: 0, dy: 0 };
const p1 = sampled.translations[name] || { dx: 0, dy: 0 };
baseBoneTranslations[name] = {
dx: lerp(finiteOr(p0.dx, 0), finiteOr(p1.dx, 0), blend),
dy: lerp(finiteOr(p0.dy, 0), finiteOr(p1.dy, 0), blend),
};
}
} else {
for (const [name, val] of Object.entries(sampled.bones)) {
baseBoneDeltas[name] = finiteOr(val, 0);
}
for (const [name, tr] of Object.entries(sampled.translations)) {
baseBoneTranslations[name] = { dx: finiteOr(tr.dx, 0), dy: finiteOr(tr.dy, 0) };
}
}
const baseParams = blendBaseParams(
blend < 1 && this._prevSnapshot ? prevParams : null,
sampled.params,
blend < 1 && this._prevSnapshot ? blend : 1,
);
let keyPoseWeight = targetKpWeight;
let prevKeyPose = null;
let prevKeyPoseWeight = 0;
if (blend < 1 && this._prevSnapshot) {
const prevKp = this._prevSnapshot.keyPose || "default";
const prevW = finiteOr(this._prevSnapshot.keyPoseWeight, 0);
if (def.keyPose === "default") {
keyPoseWeight = 0;
} else if (prevKp === def.keyPose) {
keyPoseWeight = lerp(prevW, 1, blend);
} else {
keyPoseWeight = blend;
}
if (prevKp !== "default" && prevKp !== def.keyPose && prevW > 0) {
prevKeyPose = prevKp;
prevKeyPoseWeight = prevW * (1 - blend);
}
}
this._lastBasePose = {
boneDeltas: { ...baseBoneDeltas },
boneTranslations: cloneTranslations(baseBoneTranslations),
params: { ...baseParams },
keyPose: def.keyPose,
keyPoseWeight,
};
const boneDeltas = { ...baseBoneDeltas };
const boneTranslations = cloneTranslations(baseBoneTranslations);
const activeKpDamp = this._hasKeyPoseAsset(def.keyPose) ? keyPoseWeight : 0;
const prevKpDamp = this._hasKeyPoseAsset(prevKeyPose) ? prevKeyPoseWeight : 0;
const kpDampCoverage = clamp(activeKpDamp + prevKpDamp, 0, 1);
if (kpDampCoverage > 0) {
const armScale = 1 - kpDampCoverage;
for (let i = 0; i < ARM_DAMPED_BONES.length; i++) {
const armBone = ARM_DAMPED_BONES[i];
if (boneDeltas[armBone] !== undefined) {
boneDeltas[armBone] *= armScale;
}
}
}
const activeFaceOcc =
FACE_OCCLUDING_KEY_POSES.has(def.keyPose) && this._hasKeyPoseAsset(def.keyPose) ? keyPoseWeight : 0;
const prevFaceOcc =
FACE_OCCLUDING_KEY_POSES.has(prevKeyPose) && this._hasKeyPoseAsset(prevKeyPose) ? prevKeyPoseWeight : 0;
const faceOccWeight = clamp(activeFaceOcc + prevFaceOcc, 0, 1);
if (faceOccWeight > 0) {
if (boneDeltas.head !== undefined) {
boneDeltas.head = lerp(boneDeltas.head, clamp(boneDeltas.head, -0.03, 0.03), faceOccWeight);
}
if (boneDeltas.neck !== undefined) {
boneDeltas.neck = lerp(boneDeltas.neck, clamp(boneDeltas.neck, -0.015, 0.015), faceOccWeight);
}
}
const breathWave = Math.sin((this.totalTime * 2 * Math.PI) / 3.2);
const breath = 0.5 + 0.5 * breathWave;
boneDeltas.chest = (boneDeltas.chest || 0) + breathWave * 0.012;
boneDeltas.shoulder_L = (boneDeltas.shoulder_L || 0) - breathWave * 0.015;
boneDeltas.shoulder_R = (boneDeltas.shoulder_R || 0) + breathWave * 0.015;
boneTranslations.chest = {
dx: boneTranslations.chest?.dx || 0,
dy: (boneTranslations.chest?.dy || 0) - breathWave * 1.6,
};
const tailBase = this.totalTime * 2.1;
boneDeltas.tail_1 = (boneDeltas.tail_1 || 0) + Math.sin(tailBase) * 0.06;
boneDeltas.tail_2 = (boneDeltas.tail_2 || 0) + Math.sin(tailBase - 0.7) * 0.09;
boneDeltas.tail_3 = (boneDeltas.tail_3 || 0) + Math.sin(tailBase - 1.4) * 0.11;
boneDeltas.side_tail_1 = (boneDeltas.side_tail_1 || 0) + Math.sin(tailBase) * 0.07;
boneDeltas.side_tail_2 = (boneDeltas.side_tail_2 || 0) + Math.sin(tailBase - 0.8) * 0.1;
const targetGazeX = clamp(finiteOr(state?.eyeX ?? state?.gazeX, 0), -1, 1);
const targetGazeY = clamp(finiteOr(state?.eyeY ?? state?.gazeY, 0), -1, 1);
const gazeFollow = safeDt > 0 ? 1 - Math.exp(-safeDt * 12) : 1;
this._gazeX = lerp(this._gazeX, targetGazeX, gazeFollow);
this._gazeY = lerp(this._gazeY, targetGazeY, gazeFollow);
const autoBlink = this._updateBlink(safeDt);
const turn = this._updateTurn(safeDt);
const finalBlinkL = clamp(Math.max(baseParams.blinkL, autoBlink), 0, 1);
const finalBlinkR = clamp(Math.max(baseParams.blinkR, autoBlink), 0, 1);
let rawHeadYaw = clamp(
baseParams.headYaw + this._gazeX * 0.45 + finiteOr(state?.headYaw, 0) + turn.turnHeadYaw,
-1,
1,
);
let rawHeadPitch = clamp(
baseParams.headPitch + this._gazeY * 0.35 + finiteOr(state?.headPitch, 0),
-1,
1,
);
if (faceOccWeight > 0) {
rawHeadYaw = lerp(rawHeadYaw, clamp(rawHeadYaw, -0.18, 0.18), faceOccWeight);
rawHeadPitch = lerp(rawHeadPitch, clamp(rawHeadPitch, -0.08, 0.08), faceOccWeight);
}
const params = {
headYaw: rawHeadYaw,
headPitch: rawHeadPitch,
bodyYaw: clamp(baseParams.bodyYaw + this._gazeX * 0.15, -1, 1),
eyeX: clamp(baseParams.eyeX + this._gazeX * 0.75, -1, 1),
eyeY: clamp(baseParams.eyeY + this._gazeY * 0.75, -1, 1),
blinkL: finalBlinkL,
blinkR: finalBlinkR,
eyeOpenL: 1 - finalBlinkL,
eyeOpenR: 1 - finalBlinkR,
mouthState: baseParams.mouthState,
mouthOpen: clamp(baseParams.mouthOpen, 0, 1),
blush: clamp(baseParams.blush, 0, 1),
starEye: clamp(baseParams.starEye, 0, 1),
breath,
emotion: def.emotion,
};
const result = {
clip: this.currentClip,
renderMode: routing.renderMode,
videoClip: routing.videoClip,
videoMirrorX: routing.videoMirrorX,
videoCrossfadeMs: routing.videoCrossfadeMs,
view: turn.view,
flipX: turn.flipX,
scaleX: turn.scaleX,
alphaFront: turn.alphaFront,
alphaSide: turn.alphaSide,
armPose: def.armPose,
keyPose: def.keyPose,
keyPoseWeight,
prevKeyPose,
prevKeyPoseWeight,
params,
boneDeltas,
boneTranslations,
turnImpulseX: turn.turnImpulseX,
particleEffect: def.particleEffect,
};
if (pendingComplete) {
pendingComplete();
}
return result;
}
}
return { ALL_CLIPS, KEY_POSES, HYBRID_VIDEO_CLIPS, BuddyAnimator };
})();
const { ALL_CLIPS, KEY_POSES, HYBRID_VIDEO_CLIPS, BuddyAnimator } = __mod_animator_js;
const __mod_renderer_js = (() => {
const CANVAS_W = 1120;
const CANVAS_H = 1640;
const ALPHA_HIT_THRESHOLD = 20;
const MAX_BONES = 64;
const ZONE_PRIORITY = ["cheek", "head", "tail"];
const FACE_OCCLUDING_KEY_POSES = new Set(["facepalm", "chin_rest", "shy_cover"]);
function isHeadOrFaceSlot(name) {
return (
name === "head_face_base" ||
name.startsWith("eye_") ||
name.startsWith("eyelid_") ||
name.startsWith("brow_") ||
name.startsWith("mouth_") ||
name === "blush" ||
name === "fx_face" ||
name === "ear_L" ||
name === "ear_R" ||
name === "hair_front" ||
name === "hair_side_L" ||
name === "hair_side_R" ||
name === "head_acc" ||
name === "prop_fx"
);
}
const PARTICLE_PRESETS = {
heart: { glyph: "♥", color: "#ff5c8d", vy: -52, spreadX: 38, size: 18, life: 1.0 },
hearts: { glyph: "♥", color: "#ff5c8d", vy: -52, spreadX: 38, size: 18, life: 1.0 },
star: { glyph: "★", color: "#ffd54f", vy: -48, spreadX: 54, size: 18, life: 1.0 },
stars: { glyph: "★", color: "#ffd54f", vy: -48, spreadX: 54, size: 18, life: 1.0 },
sparkle: { glyph: "✦", color: "#ffe082", vy: -42, spreadX: 60, size: 16, life: 0.95 },
"outfit-sparkle": { glyph: "✦", color: "#ffeb78", vy: -65, spreadX: 160, size: 20, life: 0.95 },
anger: { glyph: "💢", color: "#ff4757", vy: -26, spreadX: 28, size: 20, life: 0.9 },
zzz: { glyph: "Z", color: "#90caf9", vy: -36, spreadX: 20, size: 17, life: 1.3 },
code_spark: { glyph: "</>", color: "#64ffda", vy: -44, spreadX: 70, size: 13, life: 0.85 },
spark: { glyph: "⚡", color: "#40c4ff", vy: -54, spreadX: 58, size: 16, life: 0.8 },
sparks: { glyph: "⚡", color: "#40c4ff", vy: -54, spreadX: 58, size: 16, life: 0.8 },
sweat: { glyph: "💧", color: "#4fc3f7", vy: 36, spreadX: 26, size: 16, life: 0.85 },
shock: { glyph: "!", color: "#ffca28", vy: -46, spreadX: 44, size: 20, life: 0.75 },
question: { glyph: "?", color: "#b388ff", vy: -34, spreadX: 24, size: 20, life: 1.0 },
};
const VERT_SRC = `#version 300 es
precision highp float;
layout(location = 0) in vec2 aPos;
layout(location = 1) in vec2 aUv;
layout(location = 2) in vec4 aBoneIndices;
layout(location = 3) in vec4 aBoneWeights;
uniform vec4 uBoneRow0[${MAX_BONES}];
uniform vec4 uBoneRow1[${MAX_BONES}];
uniform vec2 uCanvasSize;
uniform vec2 uParallaxOffset;
uniform vec2 uSlotPivot;
uniform float uSlotScaleX;
uniform float uSlotScaleY;
uniform float uFlipX;
uniform float uScaleX;
out vec2 vUv;
vec2 transformBone(vec2 p, int idx) {
int b = clamp(idx, 0, ${MAX_BONES - 1});
vec4 r0 = uBoneRow0[b];
vec4 r1 = uBoneRow1[b];
return vec2(dot(r0.xy, p) + r0.z, dot(r1.xy, p) + r1.z);
}
void main() {
vec2 localP = aPos;
if (uSlotScaleX != 1.0 || uSlotScaleY != 1.0) {
localP = uSlotPivot + vec2(
(localP.x - uSlotPivot.x) * uSlotScaleX,
(localP.y - uSlotPivot.y) * uSlotScaleY
);
}
float wSum = aBoneWeights.x + aBoneWeights.y + aBoneWeights.z + aBoneWeights.w;
vec2 skinned = vec2(0.0);
if (wSum > 0.0001) {
skinned += transformBone(localP, int(aBoneIndices.x + 0.5)) * aBoneWeights.x;
skinned += transformBone(localP, int(aBoneIndices.y + 0.5)) * aBoneWeights.y;
skinned += transformBone(localP, int(aBoneIndices.z + 0.5)) * aBoneWeights.z;
skinned += transformBone(localP, int(aBoneIndices.w + 0.5)) * aBoneWeights.w;
skinned /= wSum;
} else {
skinned = localP;
}
skinned += uParallaxOffset;
float cx = uCanvasSize.x * 0.5;
skinned.x = cx + (skinned.x - cx) * uFlipX * uScaleX;
vec2 ndc = vec2(
(skinned.x / uCanvasSize.x) * 2.0 - 1.0,
1.0 - (skinned.y / uCanvasSize.y) * 2.0
);
gl_Position = vec4(ndc, 0.0, 1.0);
vUv = aUv;
}`;
const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uTex;
uniform float uOpacity;
uniform vec3 uTintColor;
uniform float uTintStrength;
uniform vec3 uLightShift;
uniform float uPremultiplied;
out vec4 outColor;
void main() {
vec4 tex = texture(uTex, vUv);
if (tex.a <= 0.001 || uOpacity <= 0.001) discard;
vec3 straight = uPremultiplied > 0.5 ? clamp(tex.rgb / tex.a, 0.0, 1.0) : tex.rgb;
vec3 tinted = mix(straight, straight * uTintColor, clamp(uTintStrength, 0.0, 1.0));
tinted = clamp(tinted + uLightShift, 0.0, 1.0);
float a = tex.a * clamp(uOpacity, 0.0, 1.0);
outColor = vec4(tinted * a, a);
}`;
function clamp(v, min, max) {
if (!Number.isFinite(v)) return min;
return v < min ? min : v > max ? max : v;
}
function pointInZone(x, y, zone) {
if (!zone) return false;
if (Array.isArray(zone)) {
for (let i = 0; i < zone.length; i++) {
if (pointInZone(x, y, zone[i])) return true;
}
return false;
}
const r = zone.r;
if (!(typeof r === "number" && Number.isFinite(r) && r > 0)) return false;
const dx = x - zone.cx;
const dy = y - zone.cy;
return dx * dx + dy * dy <= r * r;
}
function evaluateHitAndZones(x, y, alphaMask, zones = {}) {
if (!alphaMask || !alphaMask.data || alphaMask.w <= 0 || alphaMask.h <= 0) {
return { hit: false, zone: null };
}
if (!Number.isFinite(x) || !Number.isFinite(y)) {
return { hit: false, zone: null };
}
const ix = Math.floor(x);
const iy = Math.floor(y);
if (ix < 0 || iy < 0 || ix >= alphaMask.w || iy >= alphaMask.h) {
return { hit: false, zone: null };
}
const alpha = alphaMask.data[iy * alphaMask.w + ix] ?? 0;
if (alpha < ALPHA_HIT_THRESHOLD) {
return { hit: false, zone: null };
}
if (zones && typeof zones === "object") {
for (let i = 0; i < ZONE_PRIORITY.length; i++) {
const name = ZONE_PRIORITY[i];
if (pointInZone(x, y, zones[name])) {
return { hit: true, zone: name };
}
}
}
return { hit: true, zone: "body" };
}
function createScratchCanvas(w, h) {
if (typeof OffscreenCanvas !== "undefined") {
return new OffscreenCanvas(w, h);
}
if (typeof document !== "undefined" && typeof document.createElement === "function") {
const c = document.createElement("canvas");
c.width = w;
c.height = h;
return c;
}
return null;
}
function buildAlphaHitMask(width, height, sourceAlphaOrCanvas, targetW = 112, targetH = 164) {
const tw = Math.max(1, Math.round(targetW));
const th = Math.max(1, Math.round(targetH));
const out = new Uint8Array(tw * th);
if (!sourceAlphaOrCanvas) return { w: tw, h: th, data: out };
let buf = null;
let sw = Math.max(1, Math.round(width || tw));
let sh = Math.max(1, Math.round(height || th));
if (
typeof sourceAlphaOrCanvas === "object" &&
"data" in sourceAlphaOrCanvas &&
sourceAlphaOrCanvas.data
) {
buf = sourceAlphaOrCanvas.data;
if (Number.isFinite(sourceAlphaOrCanvas.width) && sourceAlphaOrCanvas.width > 0) {
sw = Math.round(sourceAlphaOrCanvas.width);
}
if (Number.isFinite(sourceAlphaOrCanvas.height) && sourceAlphaOrCanvas.height > 0) {
sh = Math.round(sourceAlphaOrCanvas.height);
}
} else if (
typeof sourceAlphaOrCanvas === "object" &&
typeof sourceAlphaOrCanvas.length === "number"
) {
buf = sourceAlphaOrCanvas;
} else {
const scratch = createScratchCanvas(tw, th);
const ctx = scratch?.getContext?.("2d", { willReadFrequently: true });
if (ctx && typeof ctx.drawImage === "function") {
try {
ctx.clearRect(0, 0, tw, th);
ctx.drawImage(sourceAlphaOrCanvas, 0, 0, tw, th);
const imgData = ctx.getImageData(0, 0, tw, th).data;
for (let i = 0; i < tw * th; i++) {
out[i] = imgData[i * 4 + 3];
}
return { w: tw, h: th, data: out };
} catch {
return { w: tw, h: th, data: out };
}
}
return { w: tw, h: th, data: out };
}
const stride = buf.length >= sw * sh * 4 ? 4 : 1;
const offset = stride === 4 ? 3 : 0;
for (let ty = 0; ty < th; ty++) {
const sy0 = Math.floor((ty * sh) / th);
const sy1 = Math.max(sy0 + 1, Math.min(sh, Math.ceil(((ty + 1) * sh) / th)));
for (let tx = 0; tx < tw; tx++) {
const sx0 = Math.floor((tx * sw) / tw);
const sx1 = Math.max(sx0 + 1, Math.min(sw, Math.ceil(((tx + 1) * sw) / tw)));
let maxA = 0;
for (let sy = sy0; sy < sy1; sy++) {
const rowBase = sy * sw;
for (let sx = sx0; sx < sx1; sx++) {
const idx = (rowBase + sx) * stride + offset;
if (idx < buf.length) {
const a = buf[idx];
if (a > maxA) maxA = a;
if (maxA === 255) break;
}
}
if (maxA === 255) break;
}
out[ty * tw + tx] = maxA;
}
}
return { w: tw, h: th, data: out };
}
function buildAlphaHitMaskFromSlots(
slots,
canvasW = CANVAS_W,
canvasH = CANVAS_H,
targetW = 112,
targetH = 164,
atlasRgba = null,
) {
const tw = Math.max(1, Math.round(targetW));
const th = Math.max(1, Math.round(targetH));
const data = new Uint8Array(tw * th);
if (!Array.isArray(slots) || slots.length === 0) {
return { w: tw, h: th, data };
}
const sx = tw / Math.max(1, canvasW);
const sy = th / Math.max(1, canvasH);
const hasAtlas = Boolean(atlasRgba && atlasRgba.data && atlasRgba.width > 0 && atlasRgba.height > 0);
const aw = hasAtlas ? atlasRgba.width : 0;
const ah = hasAtlas ? atlasRgba.height : 0;
const aBuf = hasAtlas ? atlasRgba.data : null;
const aStride = hasAtlas && aBuf.length >= aw * ah * 4 ? 4 : 1;
const aOff = aStride === 4 ? 3 : 0;
for (let s = 0; s < slots.length; s++) {
const slot = slots[s];
if (!slot || typeof slot.name !== "string") continue;
if (slot.name.startsWith("eyelid_") || (slot.name.startsWith("mouth_") && slot.name !== "mouth_idle")) {
continue;
}
const verts = slot.vertices;
const uvs = slot.uvs;
const indices = slot.indices;
if (!Array.isArray(verts) || !Array.isArray(indices)) continue;
for (let i = 0; i + 2 < indices.length; i += 3) {
const i0 = indices[i];
const i1 = indices[i + 1];
const i2 = indices[i + 2];
const p0 = verts[i0];
const p1 = verts[i1];
const p2 = verts[i2];
if (!p0 || !p1 || !p2) continue;
const x0 = p0[0] * sx;
const y0 = p0[1] * sy;
const x1 = p1[0] * sx;
const y1 = p1[1] * sy;
const x2 = p2[0] * sx;
const y2 = p2[1] * sy;
const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
if (Math.abs(area) < 1e-5) continue;
const invArea = 1 / area;
const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
const maxX = Math.min(tw - 1, Math.ceil(Math.max(x0, x1, x2)));
const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
const maxY = Math.min(th - 1, Math.ceil(Math.max(y0, y1, y2)));
const uv0 = hasAtlas && uvs?.[i0] ? uvs[i0] : null;
const uv1 = hasAtlas && uvs?.[i1] ? uvs[i1] : null;
const uv2 = hasAtlas && uvs?.[i2] ? uvs[i2] : null;
for (let py = minY; py <= maxY; py++) {
const cy = py + 0.5;
for (let px = minX; px <= maxX; px++) {
const cx = px + 0.5;
const w0 = ((x1 - cx) * (y2 - cy) - (y1 - cy) * (x2 - cx)) * invArea;
const w1 = ((x2 - cx) * (y0 - cy) - (y2 - cy) * (x0 - cx)) * invArea;
const w2 = 1 - w0 - w1;
if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
let alpha = 255;
if (hasAtlas && uv0 && uv1 && uv2) {
const u = clamp(w0 * uv0[0] + w1 * uv1[0] + w2 * uv2[0], 0, 1);
const v = clamp(w0 * uv0[1] + w1 * uv1[1] + w2 * uv2[1], 0, 1);
const ax = Math.min(aw - 1, Math.floor(u * aw));
const ay = Math.min(ah - 1, Math.floor(v * ah));
alpha = aBuf[(ay * aw + ax) * aStride + aOff] ?? 0;
}
const cell = py * tw + px;
if (alpha > data[cell]) data[cell] = alpha;
}
}
}
}
return { w: tw, h: th, data };
}
function compileShader(gl, type, source) {
const shader = gl.createShader(type);
gl.shaderSource(shader, source);
gl.compileShader(shader);
if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
const info = gl.getShaderInfoLog(shader);
gl.deleteShader(shader);
throw new Error(`WebGL2 shader compile failed: ${info}`);
}
return shader;
}
function isRealWebGL2(gl) {
return Boolean(
gl &&
typeof gl.createShader === "function" &&
typeof gl.createProgram === "function" &&
typeof gl.drawElements === "function",
);
}
function computeSlotBounds(vertices) {
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
for (let i = 0; i < vertices.length; i++) {
const [vx, vy] = vertices[i];
if (vx < minX) minX = vx;
if (vy < minY) minY = vy;
if (vx > maxX) maxX = vx;
if (vy > maxY) maxY = vy;
}
if (!Number.isFinite(minX)) {
return { minX: 0, minY: 0, maxX: 0, maxY: 0, cx: 0, cy: 0 };
}
return {
minX,
minY,
maxX,
maxY,
cx: (minX + maxX) * 0.5,
cy: (minY + maxY) * 0.5,
};
}
function skinPointJS(skinMats, boneIdx, x, y) {
const off = boneIdx * BONE_MATRIX_STRIDE;
if (!skinMats || off + 5 >= skinMats.length) return [x, y];
const a = skinMats[off + 0];
const b = skinMats[off + 1];
const c = skinMats[off + 2];
const d = skinMats[off + 3];
const tx = skinMats[off + 4];
const ty = skinMats[off + 5];
return [a * x + c * y + tx, b * x + d * y + ty];
}
class WebGL2Renderer {
constructor(canvas, opts = {}) {
this.canvas = canvas || null;
this.overlayCanvas = opts.overlayCanvas || null;
this.gl = opts.gl || null;
this.dpr = Number.isFinite(opts.dpr) && opts.dpr > 0 ? opts.dpr : (typeof window !== "undefined" && window.devicePixelRatio) || 1;
this.cssWidth = 205;
this.cssHeight = 300;
this.lightShift = Array.isArray(opts.lightShift) ? [...opts.lightShift] : [0, 0, 0];
this.program = null;
this.uniforms = {};
this._quadVao = null;
this._quadVbo = null;
this._quadEbo = null;
this._quadFloats = new Float32Array(4 * 12);
this._boneRow0 = new Float32Array(MAX_BONES * 4);
this._boneRow1 = new Float32Array(MAX_BONES * 4);
this._resetIdentityBones();
this._viewMeshes = { front: [], side: [] };
this._particles = [];
this._debugOverlay = { bones: false, mesh: false, zones: false };
this._overlayCtx = null;
this.lastTriangleCount = 0;
}
_resetIdentityBones() {
this._boneRow0.fill(0);
this._boneRow1.fill(0);
for (let i = 0; i < MAX_BONES; i++) {
this._boneRow0[i * 4 + 0] = 1;
this._boneRow1[i * 4 + 1] = 1;
}
}
init() {
if (!this.gl && this.canvas && typeof this.canvas.getContext === "function") {
this.gl = this.canvas.getContext("webgl2", {
alpha: true,
premultipliedAlpha: true,
antialias: true,
preserveDrawingBuffer: false,
});
}
if (this.overlayCanvas && typeof this.overlayCanvas.getContext === "function") {
this._overlayCtx = this.overlayCanvas.getContext("2d");
}
if (!isRealWebGL2(this.gl)) return false;
const gl = this.gl;
const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
const prog = gl.createProgram();
gl.attachShader(prog, vs);
gl.attachShader(prog, fs);
gl.linkProgram(prog);
gl.deleteShader(vs);
gl.deleteShader(fs);
if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
const info = gl.getProgramInfoLog(prog);
gl.deleteProgram(prog);
throw new Error(`WebGL2 program link failed: ${info}`);
}
this.program = prog;
this.uniforms = {
boneRow0: gl.getUniformLocation(prog, "uBoneRow0"),
boneRow1: gl.getUniformLocation(prog, "uBoneRow1"),
canvasSize: gl.getUniformLocation(prog, "uCanvasSize"),
parallaxOffset: gl.getUniformLocation(prog, "uParallaxOffset"),
slotPivot: gl.getUniformLocation(prog, "uSlotPivot"),
slotScaleX: gl.getUniformLocation(prog, "uSlotScaleX"),
slotScaleY: gl.getUniformLocation(prog, "uSlotScaleY"),
flipX: gl.getUniformLocation(prog, "uFlipX"),
scaleX: gl.getUniformLocation(prog, "uScaleX"),
tex: gl.getUniformLocation(prog, "uTex"),
opacity: gl.getUniformLocation(prog, "uOpacity"),
tintColor: gl.getUniformLocation(prog, "uTintColor"),
tintStrength: gl.getUniformLocation(prog, "uTintStrength"),
lightShift: gl.getUniformLocation(prog, "uLightShift"),
premultiplied: gl.getUniformLocation(prog, "uPremultiplied"),
};
this._quadVao = gl.createVertexArray();
this._quadVbo = gl.createBuffer();
this._quadEbo = gl.createBuffer();
gl.bindVertexArray(this._quadVao);
gl.bindBuffer(gl.ARRAY_BUFFER, this._quadVbo);
gl.bufferData(gl.ARRAY_BUFFER, this._quadFloats.byteLength, gl.DYNAMIC_DRAW);
this._bindVertexLayout(gl);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this._quadEbo);
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([0, 1, 2, 0, 2, 3]), gl.STATIC_DRAW);
gl.bindVertexArray(null);
gl.enable(gl.BLEND);
gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
return true;
}
_bindVertexLayout(gl) {
const stride = 12 * 4;
gl.enableVertexAttribArray(0);
gl.vertexAttribPointer(0, 2, gl.FLOAT, false, stride, 0);
gl.enableVertexAttribArray(1);
gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 8);
gl.enableVertexAttribArray(2);
gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 16);
gl.enableVertexAttribArray(3);
gl.vertexAttribPointer(3, 4, gl.FLOAT, false, stride, 32);
}
setLightShift(rgbShift = [0, 0, 0]) {
if (Array.isArray(rgbShift) && rgbShift.length >= 3) {
this.lightShift = [
clamp(rgbShift[0], -0.4, 0.4),
clamp(rgbShift[1], -0.4, 0.4),
clamp(rgbShift[2], -0.4, 0.4),
];
}
}
setDarkTheme(isDark) {
this.lightShift = isDark ? [-0.03, -0.025, 0.015] : [0, 0, 0];
}
setDebugOverlay(cfg = {}) {
if (!cfg || typeof cfg !== "object") return;
if (typeof cfg.bones === "boolean") this._debugOverlay.bones = cfg.bones;
if (typeof cfg.mesh === "boolean") this._debugOverlay.mesh = cfg.mesh;
if (typeof cfg.zones === "boolean") this._debugOverlay.zones = cfg.zones;
}
resize(cssWidth, cssHeight, dpr = this.dpr) {
this.cssWidth = Math.max(1, cssWidth);
this.cssHeight = Math.max(1, cssHeight);
this.dpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
const pixelW = Math.max(1, Math.round(this.cssWidth * this.dpr));
const pixelH = Math.max(1, Math.round(this.cssHeight * this.dpr));
for (const target of [this.canvas, this.overlayCanvas]) {
if (!target) continue;
target.width = pixelW;
target.height = pixelH;
if (target.style) {
target.style.width = `${this.cssWidth}px`;
target.style.height = `${this.cssHeight}px`;
}
}
if (isRealWebGL2(this.gl)) {
this.gl.viewport(0, 0, pixelW, pixelH);
}
}
_disposeViewMeshes() {
const gl = this.gl;
const canDelete = isRealWebGL2(gl);
for (const viewKey of ["front", "side"]) {
for (const m of this._viewMeshes[viewKey]) {
if (canDelete) {
if (m.vao) gl.deleteVertexArray(m.vao);
if (m.vbo) gl.deleteBuffer(m.vbo);
if (m.ebo) gl.deleteBuffer(m.ebo);
}
}
this._viewMeshes[viewKey] = [];
}
}
uploadOutfitMeshes(manifest) {
this._disposeViewMeshes();
if (!manifest) return;
const gl = this.gl;
const canUpload = isRealWebGL2(gl);
for (const viewKey of ["front", "side"]) {
const slots = Array.isArray(manifest[viewKey]?.slots) ? manifest[viewKey].slots : [];
const sorted = [...slots].sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
const list = [];
for (let i = 0; i < sorted.length; i++) {
const slot = sorted[i];
const verts = slot.vertices || [];
const uvs = slot.uvs || [];
const indices = slot.indices || [];
const boneIdx = slot.boneIndices || [];
const weights = slot.weights || [];
const bounds = computeSlotBounds(verts);
const rec = {
slot,
name: slot.name,
z: slot.z ?? 0,
bounds,
indexCount: indices.length,
vao: null,
vbo: null,
ebo: null,
};
if (canUpload && verts.length > 0 && indices.length > 0) {
const vData = new Float32Array(verts.length * 12);
for (let v = 0; v < verts.length; v++) {
const o = v * 12;
const pt = verts[v] || [0, 0];
const uv = uvs[v] || [0, 0];
const bi = boneIdx[v] || [0, 0, 0, 0];
const bw = weights[v] || [1, 0, 0, 0];
vData[o + 0] = pt[0];
vData[o + 1] = pt[1];
vData[o + 2] = uv[0];
vData[o + 3] = uv[1];
vData[o + 4] = bi[0];
vData[o + 5] = bi[1];
vData[o + 6] = bi[2];
vData[o + 7] = bi[3];
vData[o + 8] = bw[0];
vData[o + 9] = bw[1];
vData[o + 10] = bw[2];
vData[o + 11] = bw[3];
}
const vao = gl.createVertexArray();
const vbo = gl.createBuffer();
const ebo = gl.createBuffer();
gl.bindVertexArray(vao);
gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
gl.bufferData(gl.ARRAY_BUFFER, vData, gl.STATIC_DRAW);
this._bindVertexLayout(gl);
gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ebo);
gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);
gl.bindVertexArray(null);
rec.vao = vao;
rec.vbo = vbo;
rec.ebo = ebo;
}
list.push(rec);
}
this._viewMeshes[viewKey] = list;
}
}
emitParticles(effect, originX = 560, originY = 380, count = 8) {
if (!effect || !PARTICLE_PRESETS[effect]) return;
const preset = PARTICLE_PRESETS[effect];
const n = Math.max(1, Math.min(40, count));
for (let i = 0; i < n; i++) {
const angle = (Math.PI * 2 * i) / n + (Math.random() - 0.5) * 0.5;
const speed = effect === "outfit-sparkle" ? 80 + Math.random() * 140 : 20 + Math.random() * 35;
this._particles.push({
glyph: preset.glyph,
color: preset.color,
x: originX + (Math.random() - 0.5) * preset.spreadX,
y: originY + (Math.random() - 0.5) * 24,
vx: Math.cos(angle) * speed * (effect === "outfit-sparkle" ? 1.4 : 0.45),
vy: preset.vy + Math.sin(angle) * speed * 0.35,
size: preset.size * (0.85 + Math.random() * 0.35),
age: 0,
life: preset.life * (0.8 + Math.random() * 0.4),
});
}
}
stepParticles(dt) {
if (!Number.isFinite(dt) || dt <= 0 || this._particles.length === 0) return;
const alive = [];
for (let i = 0; i < this._particles.length; i++) {
const p = this._particles[i];
p.age += dt;
if (p.age >= p.life) continue;
p.x += p.vx * dt;
p.y += p.vy * dt;
p.vx *= 0.96;
alive.push(p);
}
this._particles = alive;
}
_uploadBoneMatrices(gl, skeleton) {
this._resetIdentityBones();
const mats = skeleton?.getSkinMatrices3x2?.();
if (mats) {
const count = Math.min(MAX_BONES, Math.floor(mats.length / BONE_MATRIX_STRIDE));
for (let i = 0; i < count; i++) {
const src = i * BONE_MATRIX_STRIDE;
const dst = i * 4;
this._boneRow0[dst + 0] = mats[src + 0];
this._boneRow0[dst + 1] = mats[src + 2];
this._boneRow0[dst + 2] = mats[src + 4];
this._boneRow1[dst + 0] = mats[src + 1];
this._boneRow1[dst + 1] = mats[src + 3];
this._boneRow1[dst + 2] = mats[src + 5];
}
}
gl.uniform4fv(this.uniforms.boneRow0, this._boneRow0);
gl.uniform4fv(this.uniforms.boneRow1, this._boneRow1);
}
_drawQuad(gl, texRecord, box, uvRect, boneIdx, opacity, tintColor, tintStrength, parallax, flipX, scaleX) {
if (!texRecord?.tex || !this._quadVao || opacity <= 0.001) return;
const [x, y, w, h] = box;
const [u0, v0, u1, v1] = uvRect || [0, 0, 1, 1];
const pts = [
[x, y, u0, v0],
[x + w, y, u1, v0],
[x + w, y + h, u1, v1],
[x, y + h, u0, v1],
];
for (let i = 0; i < 4; i++) {
const o = i * 12;
this._quadFloats[o + 0] = pts[i][0];
this._quadFloats[o + 1] = pts[i][1];
this._quadFloats[o + 2] = pts[i][2];
this._quadFloats[o + 3] = pts[i][3];
this._quadFloats[o + 4] = boneIdx;
this._quadFloats[o + 5] = 0;
this._quadFloats[o + 6] = 0;
this._quadFloats[o + 7] = 0;
this._quadFloats[o + 8] = 1;
this._quadFloats[o + 9] = 0;
this._quadFloats[o + 10] = 0;
this._quadFloats[o + 11] = 0;
}
gl.bindVertexArray(this._quadVao);
gl.bindBuffer(gl.ARRAY_BUFFER, this._quadVbo);
gl.bufferSubData(gl.ARRAY_BUFFER, 0, this._quadFloats);
gl.activeTexture(gl.TEXTURE0);
gl.bindTexture(gl.TEXTURE_2D, texRecord.tex);
gl.uniform1i(this.uniforms.tex, 0);
gl.uniform2f(this.uniforms.parallaxOffset, parallax.dx, parallax.dy);
gl.uniform2f(this.uniforms.slotPivot, x + w * 0.5, y + h * 0.5);
gl.uniform1f(this.uniforms.slotScaleX, parallax.scaleX ?? 1);
gl.uniform1f(this.uniforms.slotScaleY, 1);
gl.uniform1f(this.uniforms.flipX, flipX);
gl.uniform1f(this.uniforms.scaleX, scaleX);
gl.uniform1f(this.uniforms.opacity, opacity);
gl.uniform3f(this.uniforms.tintColor, tintColor[0], tintColor[1], tintColor[2]);
gl.uniform1f(this.uniforms.tintStrength, tintStrength);
gl.uniform1f(this.uniforms.premultiplied, texRecord.premultiplied === false ? 0 : 1);
gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
this.lastTriangleCount += 2;
}
_drawOverlay2D(ctx, frameContext) {
if (!ctx || !this.overlayCanvas) return;
const pw = this.overlayCanvas.width;
const ph = this.overlayCanvas.height;
ctx.clearRect(0, 0, pw, ph);
const sx = pw / CANVAS_W;
const sy = ph / CANVAS_H;
for (let i = 0; i < this._particles.length; i++) {
const p = this._particles[i];
const t = p.age / p.life;
ctx.save();
ctx.globalAlpha = Math.max(0, 1 - t * t);
ctx.fillStyle = p.color;
ctx.font = `bold ${Math.round(p.size * sy)}px sans-serif`;
ctx.textAlign = "center";
ctx.textBaseline = "middle";
ctx.fillText(p.glyph, p.x * sx, p.y * sy);
ctx.restore();
}
const sk = frameContext.skeleton;
if (this._debugOverlay.mesh && sk) {
const viewMeshes = this._viewMeshes[frameContext.view === "side" ? "side" : "front"] || [];
const mats = sk.getSkinMatrices3x2?.();
ctx.save();
ctx.strokeStyle = "rgba(64, 196, 255, 0.35)";
ctx.lineWidth = 1;
for (let m = 0; m < viewMeshes.length; m++) {
const slot = viewMeshes[m].slot;
const verts = slot.vertices || [];
const idxs = slot.indices || [];
const bi = slot.boneIndices || [];
ctx.beginPath();
for (let k = 0; k + 2 < idxs.length; k += 3) {
const p0 = skinPointJS(mats, bi[idxs[k]]?.[0] ?? 0, verts[idxs[k]][0], verts[idxs[k]][1]);
const p1 = skinPointJS(mats, bi[idxs[k + 1]]?.[0] ?? 0, verts[idxs[k + 1]][0], verts[idxs[k + 1]][1]);
const p2 = skinPointJS(mats, bi[idxs[k + 2]]?.[0] ?? 0, verts[idxs[k + 2]][0], verts[idxs[k + 2]][1]);
ctx.moveTo(p0[0] * sx, p0[1] * sy);
ctx.lineTo(p1[0] * sx, p1[1] * sy);
ctx.lineTo(p2[0] * sx, p2[1] * sy);
ctx.closePath();
}
ctx.stroke();
}
ctx.restore();
}
if (this._debugOverlay.bones && sk?.bones) {
ctx.save();
ctx.strokeStyle = "#ffd54f";
ctx.fillStyle = "#ff5252";
ctx.lineWidth = Math.max(1.5, this.dpr);
for (let i = 0; i < sk.bones.length; i++) {
const b = sk.bones[i];
const pos = sk.getBoneWorldPos(b.name);
if (!pos) continue;
if (b.parent >= 0) {
const pPos = sk.getBoneWorldPos(sk.bones[b.parent].name);
if (pPos) {
ctx.beginPath();
ctx.moveTo(pPos.x * sx, pPos.y * sy);
ctx.lineTo(pos.x * sx, pos.y * sy);
ctx.stroke();
}
}
ctx.beginPath();
ctx.arc(pos.x * sx, pos.y * sy, 3 * this.dpr, 0, Math.PI * 2);
ctx.fill();
}
ctx.restore();
}
if (this._debugOverlay.zones && frameContext.zones) {
const colors = { head: "#4caf50", cheek: "#ff4081", tail: "#ff9800" };
ctx.save();
ctx.lineWidth = Math.max(1.5, this.dpr);
for (const [zName, zVal] of Object.entries(frameContext.zones)) {
const list = Array.isArray(zVal) ? zVal : [zVal];
ctx.strokeStyle = colors[zName] || "#00e5ff";
for (const circle of list) {
if (!circle) continue;
ctx.beginPath();
ctx.arc(circle.cx * sx, circle.cy * sy, circle.r * sx, 0, Math.PI * 2);
ctx.stroke();
}
}
ctx.restore();
}
}
renderFrame(frameContext = {}) {
this.lastTriangleCount = 0;
const gl = this.gl;
if (isRealWebGL2(gl) && this.program) {
gl.clearColor(0, 0, 0, 0);
gl.clear(gl.COLOR_BUFFER_BIT);
const skipRigForVideo =
(frameContext.renderMode === "video" || frameContext.renderMode === "legacy-video") &&
frameContext.videoReadyOpaque === true;
if (!skipRigForVideo) {
gl.useProgram(this.program);
gl.uniform2f(this.uniforms.canvasSize, CANVAS_W, CANVAS_H);
gl.uniform3f(this.uniforms.lightShift, this.lightShift[0], this.lightShift[1], this.lightShift[2]);
const views = [
{ key: "front", alpha: frameContext.alphaFront ?? 1, sk: frameContext.frontSkeleton || frameContext.skeleton },
{ key: "side", alpha: frameContext.alphaSide ?? 0, sk: frameContext.sideSkeleton || frameContext.skeleton },
];
for (const v of views) {
if (v.alpha <= 0.001 || !v.sk) continue;
const texRec = frameContext.textures?.[v.key];
if (!texRec?.tex) continue;
this._uploadBoneMatrices(gl, v.sk);
const meshes = this._viewMeshes[v.key] || [];
const flipX = frameContext.flipX ? -1 : 1;
const scaleX = frameContext.scaleX ?? 1;
const params = frameContext.params || {};
const mouthTarget = `mouth_${params.mouthState || "idle"}`;
const hasExactMouth = meshes.some((m) => m.name === mouthTarget);
const kpMap = frameContext.outfit?.keyPoses || {};
const frontAtlas = frameContext.outfit?.front?.atlas;
const resolveKpTex = (kpEntry) => {
if (!kpEntry) return null;
const kpAtlas = kpEntry.atlas || kpEntry.path;
if (!kpAtlas || kpAtlas === frontAtlas) return texRec;
return frameContext.textures?.[`kpAtlas:${kpAtlas}`] || null;
};
const activeKp = frameContext.keyPose && frameContext.keyPose !== "default" ? kpMap[frameContext.keyPose] : null;
const prevKp = frameContext.prevKeyPose ? kpMap[frameContext.prevKeyPose] : null;
const activeKpTex = resolveKpTex(activeKp);
const prevKpTex = resolveKpTex(prevKp);
const activeKpW = activeKp && activeKpTex?.tex ? frameContext.keyPoseWeight || 0 : 0;
const prevKpW = prevKp && prevKpTex?.tex ? frameContext.prevKeyPoseWeight || 0 : 0;
const activeFullBody = Boolean(activeKp?.fullBody && activeKpTex?.tex && activeKpW > 0.005);
const prevFullBody = Boolean(prevKp?.fullBody && prevKpTex?.tex && prevKpW > 0.005);
const fullBodyCoverage =
v.key === "front"
? clamp((activeFullBody ? activeKpW : 0) + (prevFullBody ? prevKpW : 0), 0, 1)
: 0;
const baseRigAlpha = Math.max(0, 1 - fullBodyCoverage);
const activeArmPose = frameContext.armPose;
const activeArmVar =
!activeKp && activeArmPose && activeArmPose !== "idle" && activeArmPose !== "default"
? frameContext.outfit?.armVariants?.variants?.[activeArmPose]
: null;
const activeArmTex = activeArmVar ? frameContext.textures?.[`armVar:${activeArmPose}`] : null;
const hasArmVariantOverlay = Boolean(activeArmVar && activeArmTex?.tex);
const kpCoverage =
v.key === "front"
? Math.min(1, Math.max(activeKpW + prevKpW, hasArmVariantOverlay ? 1 : 0))
: 0;
const accMap = frameContext.textures?.accessories || {};
const renderAccessory = (kind, fallbackBone) => {
if (baseRigAlpha <= 0.01) return;
const acc = accMap[kind];
if (!acc?.tex) return;
const bName = acc.anchorBone || fallbackBone;
const bIdx = v.sk.boneIndexByName?.get(bName) ?? 0;
const box = acc.bbox || [360, kind === "legwear" ? 820 : kind === "headAcc" ? 80 : 380, 400, 560];
const par = v.sk.getSlotParallaxOffset?.(kind === "headAcc" ? { parallaxX: 0.9, parallaxY: 0.8 } : null) || { dx: 0, dy: 0, scaleX: 1 };
this._drawQuad(gl, acc, box, acc.uvRect || [0, 0, 1, 1], bIdx, v.alpha * baseRigAlpha, acc.tintColor || [1, 1, 1], acc.tintColor ? 0.65 : 0, par, flipX, scaleX);
};
if (v.key === "front" && baseRigAlpha > 0.01 && accMap.cloak?.position === "back") {
renderAccessory("cloak", "chest");
}
const drawKeyPoseOverlay = (kpEntry, kpTex, weight) => {
if (!kpEntry || !kpTex?.tex || !(weight > 0.005)) return;
const box = kpEntry.diffBbox || kpEntry.bbox;
if (!Array.isArray(box) || box.length < 4) return;
const boneIdx = kpEntry.fullBody
? (v.sk.boneIndexByName?.get("hips") ?? v.sk.boneIndexByName?.get("root") ?? 0)
: (v.sk.boneIndexByName?.get("chest") ?? 0);
this._drawQuad(
gl,
kpTex,
box,
kpEntry.uvRect || [0, 0, 1, 1],
boneIdx,
v.alpha * weight,
[1, 1, 1],
0,
{ dx: 0, dy: 0, scaleX: 1 },
flipX,
scaleX,
);
};
let bodyKeyPosesDrawn = false;
const drawBodyKeyPosesOnce = () => {
if (bodyKeyPosesDrawn || v.key !== "front") return;
bodyKeyPosesDrawn = true;
if (!prevKp?.fullBody && !FACE_OCCLUDING_KEY_POSES.has(frameContext.prevKeyPose)) {
drawKeyPoseOverlay(prevKp, prevKpTex, prevKpW);
}
if (!activeKp?.fullBody && !FACE_OCCLUDING_KEY_POSES.has(frameContext.keyPose)) {
drawKeyPoseOverlay(activeKp, activeKpTex, activeKpW);
}
};
if (baseRigAlpha > 0.01) {
for (let i = 0; i < meshes.length; i++) {
const m = meshes[i];
if (!m.vao || m.indexCount === 0) continue;
if (v.key === "front" && !bodyKeyPosesDrawn && isHeadOrFaceSlot(m.name)) {
drawBodyKeyPosesOnce();
}
if (m.name.startsWith("mouth_")) {
const expected = hasExactMouth ? mouthTarget : "mouth_idle";
if (m.name !== expected) continue;
}
let opacity = v.alpha * baseRigAlpha;
let slotScaleY = 1;
let pivotX = m.bounds.cx;
let pivotY = m.bounds.cy;
const par = v.sk.getSlotParallaxOffset?.(m.slot) || { dx: 0, dy: 0, scaleX: 1 };
let dx = par.dx;
let dy = par.dy;
if (m.name.startsWith("eyelid_")) {
const blink = m.name.endsWith("_L") ? params.blinkL || 0 : params.blinkR || 0;
if (blink <= 0.02) continue;
slotScaleY = clamp(blink, 0.05, 1);
pivotY = m.bounds.minY;
opacity *= clamp(blink * 4, 0, 1);
} else if (m.name.startsWith("eye_pupil_")) {
dx += (params.eyeX || 0) * 4.0;
dy += (params.eyeY || 0) * 2.8;
} else if (m.name.startsWith("eye_lash_")) {
const blink = m.name.endsWith("_L") ? params.blinkL || 0 : params.blinkR || 0;
dy += blink * 7.0;
} else if (m.name === "blush") {
opacity *= clamp(params.blush || 0, 0, 1);
} else if (
(m.name === "arm_L" || m.name === "arm_R" || m.name === "cloak_front_L" || m.name === "cloak_front_R") &&
kpCoverage > 0
) {
opacity *= Math.max(0, 1 - kpCoverage);
}
if (opacity <= 0.01) continue;
gl.bindVertexArray(m.vao);
gl.activeTexture(gl.TEXTURE0);
gl.bindTexture(gl.TEXTURE_2D, texRec.tex);
gl.uniform1i(this.uniforms.tex, 0);
gl.uniform2f(this.uniforms.parallaxOffset, dx, dy);
gl.uniform2f(this.uniforms.slotPivot, pivotX, pivotY);
gl.uniform1f(this.uniforms.slotScaleX, par.scaleX);
gl.uniform1f(this.uniforms.slotScaleY, slotScaleY);
gl.uniform1f(this.uniforms.flipX, flipX);
gl.uniform1f(this.uniforms.scaleX, scaleX);
gl.uniform1f(this.uniforms.opacity, opacity);
gl.uniform3f(this.uniforms.tintColor, 1, 1, 1);
gl.uniform1f(this.uniforms.tintStrength, 0);
gl.uniform1f(this.uniforms.premultiplied, texRec.premultiplied === false ? 0 : 1);
gl.drawElements(gl.TRIANGLES, m.indexCount, gl.UNSIGNED_SHORT, 0);
this.lastTriangleCount += m.indexCount / 3;
if (v.key === "front" && m.name === "body_legs") {
renderAccessory("legwear", "hips");
} else if (v.key === "front" && m.name === "arm_R" && accMap.cloak?.position !== "back") {
renderAccessory("cloak", "chest");
}
}
}
if (v.key === "front") {
if (baseRigAlpha > 0.01) {
drawBodyKeyPosesOnce();
renderAccessory("headAcc", "head");
if (!prevKp?.fullBody && FACE_OCCLUDING_KEY_POSES.has(frameContext.prevKeyPose)) {
drawKeyPoseOverlay(prevKp, prevKpTex, prevKpW);
}
if (!activeKp?.fullBody && FACE_OCCLUDING_KEY_POSES.has(frameContext.keyPose)) {
drawKeyPoseOverlay(activeKp, activeKpTex, activeKpW);
}
if (hasArmVariantOverlay) {
const box = resolveArmVariantBox(activeArmVar, v.sk);
const tint = computeSkinTint(
frameContext.outfit.armVariants.baseSkinRgb,
frameContext.outfit.armVariants.skinTintTarget,
);
const chestIdx = v.sk.boneIndexByName?.get("chest") ?? 0;
this._drawQuad(
gl,
activeArmTex,
box,
activeArmVar.uvRect || [0, 0, 1, 1],
chestIdx,
v.alpha * baseRigAlpha,
tint.color,
tint.strength,
{ dx: 0, dy: 0, scaleX: 1 },
flipX,
scaleX,
);
}
}
if (prevFullBody) {
drawKeyPoseOverlay(prevKp, prevKpTex, prevKpW);
}
if (activeFullBody) {
drawKeyPoseOverlay(activeKp, activeKpTex, activeKpW);
}
}
}
gl.bindVertexArray(null);
}
}
this._drawOverlay2D(this._overlayCtx, frameContext);
return this.lastTriangleCount;
}
dispose() {
this._disposeViewMeshes();
const gl = this.gl;
if (isRealWebGL2(gl)) {
if (this._quadVao) gl.deleteVertexArray(this._quadVao);
if (this._quadVbo) gl.deleteBuffer(this._quadVbo);
if (this._quadEbo) gl.deleteBuffer(this._quadEbo);
if (this.program) gl.deleteProgram(this.program);
}
this._quadVao = null;
this._quadVbo = null;
this._quadEbo = null;
this.program = null;
this._particles = [];
if (this._overlayCtx && this.overlayCanvas) {
this._overlayCtx.clearRect(0, 0, this.overlayCanvas.width, this.overlayCanvas.height);
}
}
}
function resolveArmVariantBox(armVar, skeleton = null) {
if (!armVar || typeof armVar !== "object") return [280, 260, 560, 560];
if (Array.isArray(armVar.diffBbox) && armVar.diffBbox.length >= 4 && armVar.uvRect) {
return armVar.diffBbox;
}
const hasAnchors =
Array.isArray(armVar.anchorL) &&
armVar.anchorL.length >= 2 &&
Array.isArray(armVar.anchorR) &&
armVar.anchorR.length >= 2;
if (hasAnchors) {
const sw = Array.isArray(armVar.size) && armVar.size[0] > 0 ? armVar.size[0] : 560;
const sh = Array.isArray(armVar.size) && armVar.size[1] > 0 ? armVar.size[1] : 560;
const srcL = armVar.anchorL;
const srcR = armVar.anchorR;
const srcMidX = (srcL[0] + srcR[0]) * 0.5;
const srcMidY = (srcL[1] + srcR[1]) * 0.5;
const srcSpan = Math.hypot(srcR[0] - srcL[0], srcR[1] - srcL[1]);
let dstL = Array.isArray(armVar.targetAnchorL) && armVar.targetAnchorL.length >= 2 ? armVar.targetAnchorL : null;
let dstR = Array.isArray(armVar.targetAnchorR) && armVar.targetAnchorR.length >= 2 ? armVar.targetAnchorR : null;
if ((!dstL || !dstR) && skeleton?.boneIndexByName && skeleton?.bindWorldMatrices) {
const readBindPos = (name) => {
const idx = skeleton.boneIndexByName.get(name);
if (idx === undefined) return null;
const off = idx * BONE_MATRIX_STRIDE;
return [skeleton.bindWorldMatrices[off + 4], skeleton.bindWorldMatrices[off + 5]];
};
dstL = dstL || readBindPos("upper_arm_L") || readBindPos("shoulder_L");
dstR = dstR || readBindPos("upper_arm_R") || readBindPos("shoulder_R");
}
if (dstL && dstR) {
const dstMidX = (dstL[0] + dstR[0]) * 0.5;
const dstMidY = (dstL[1] + dstR[1]) * 0.5;
const dstSpan = Math.hypot(dstR[0] - dstL[0], dstR[1] - dstL[1]);
const scale = srcSpan > 1e-3 && dstSpan > 1e-3 ? clamp(dstSpan / srcSpan, 0.35, 2.5) : 1;
const drawW = sw * scale;
const drawH = sh * scale;
return [dstMidX - srcMidX * scale, dstMidY - srcMidY * scale, drawW, drawH];
}
}
if (Array.isArray(armVar.diffBbox) && armVar.diffBbox.length >= 4) {
return armVar.diffBbox;
}
return armVar.bbox || [280, 260, 560, 560];
}
function computeSkinTint(baseRgb, targetRgb) {
if (!Array.isArray(baseRgb) || !Array.isArray(targetRgb) || baseRgb.length < 3 || targetRgb.length < 3) {
return { color: [1, 1, 1], strength: 0 };
}
const color = [
clamp(targetRgb[0] / Math.max(1, baseRgb[0]), 0.4, 1.5),
clamp(targetRgb[1] / Math.max(1, baseRgb[1]), 0.4, 1.5),
clamp(targetRgb[2] / Math.max(1, baseRgb[2]), 0.4, 1.5),
];
return { color, strength: 1.0 };
}
return { CANVAS_W, CANVAS_H, ALPHA_HIT_THRESHOLD, evaluateHitAndZones, buildAlphaHitMask, buildAlphaHitMaskFromSlots, WebGL2Renderer, resolveArmVariantBox };
})();
const { CANVAS_W, CANVAS_H, ALPHA_HIT_THRESHOLD, evaluateHitAndZones, buildAlphaHitMask, buildAlphaHitMaskFromSlots, WebGL2Renderer, resolveArmVariantBox } = __mod_renderer_js;
const __mod_asset_loader_js = (() => {
const ACCESSORY_CATEGORIES = Object.freeze(["legwear", "cloak", "headAcc"]);
const BARE_LEG_MIN_SCORE = 0.45;
const DEFAULT_MAX_MEMORY_BYTES = 55 * 1024 * 1024;
function normalizeBaseUrl(baseUrl) {
const raw = typeof baseUrl === "string" && baseUrl.trim() ? baseUrl.trim() : "/buddy25d";
return raw.replace(/\/+$/, "");
}
function isAbsoluteOrRootUrl(p) {
return /^(https?:|data:|blob:|agywe:|file:|\/)/i.test(p);
}
function joinUrl(base, rel) {
if (isAbsoluteOrRootUrl(rel)) return rel;
const cleanRel = String(rel).replace(/^\/+/, "");
return `${base}/${cleanRel}`;
}
async function defaultFetchJson(url) {
const res = await fetch(url);
if (!res.ok) {
throw new Error(`Failed to fetch JSON (${res.status}): ${url}`);
}
return res.json();
}
async function defaultLoadImage(url) {
if (typeof Image === "undefined") {
throw new Error(`Image constructor unavailable for loading ${url}`);
}
const img = new Image();
img.crossOrigin = "anonymous";
img.decoding = "async";
img.src = url;
if (typeof img.decode === "function") {
await img.decode();
} else {
await new Promise((resolve, reject) => {
img.onload = resolve;
img.onerror = () => reject(new Error(`Failed to decode image: ${url}`));
});
}
return img;
}
async function defaultLoadTexture(url, gl, loadImageFn = defaultLoadImage) {
const image = await loadImageFn(url);
const width = image.naturalWidth || image.width || 0;
const height = image.naturalHeight || image.height || 0;
const bytes = Math.max(4, width * height * 4);
let tex = null;
if (gl && typeof gl.createTexture === "function") {
tex = gl.createTexture();
if (typeof gl.bindTexture === "function" && typeof gl.texImage2D === "function") {
gl.bindTexture(gl.TEXTURE_2D, tex);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
gl.pixelStorei?.(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
gl.bindTexture(gl.TEXTURE_2D, null);
}
}
return { tex, width, height, bytes, image, url };
}
function checkAccessoryCompatibility(outfit, kind) {
const poseMode = outfit?.poseMode || "standard";
const bareLegScore = typeof outfit?.bareLegScore === "number" && Number.isFinite(outfit.bareLegScore)
? outfit.bareLegScore
: 0;
if (kind === "legwear") {
if (poseMode === "native-bind") {
return { ok: false, reason: "native-bind 特殊姿态禁用丝袜/下装叠层" };
}
if (bareLegScore < BARE_LEG_MIN_SCORE) {
return { ok: false, reason: "当前套装自带袜/裤 (bareLegScore < 0.45)，禁用丝袜混搭" };
}
return { ok: true, reason: null };
}
if (kind === "cloak") {
if (poseMode === "native-bind") {
return { ok: false, reason: "native-bind 特殊姿态禁用外袍叠层" };
}
return { ok: true, reason: null };
}
if (kind === "headAcc") {
return { ok: true, reason: null };
}
return { ok: false, reason: `未知配件分类: ${kind}` };
}
function validateMixPartsCompatibility(outfit, mixParts = {}) {
const compatibleMixParts = { legwear: "", cloak: "", headAcc: "" };
const compatReport = {};
const input = mixParts && typeof mixParts === "object" ? mixParts : {};
for (const kind of ACCESSORY_CATEGORIES) {
const requested = input[kind] || "";
const check = checkAccessoryCompatibility(outfit, kind);
compatReport[kind] = { ok: check.ok, reason: check.reason, requested };
if (check.ok && requested) {
compatibleMixParts[kind] = requested;
}
}
return { compatibleMixParts, compatReport };
}
class AssetManager {
constructor(opts = {}) {
this.gl = opts.gl || null;
this.baseUrl = normalizeBaseUrl(opts.baseUrl);
this.maxMemoryBytes =
typeof opts.maxMemoryBytes === "number" && Number.isFinite(opts.maxMemoryBytes)
? opts.maxMemoryBytes
: DEFAULT_MAX_MEMORY_BYTES;
this.fetchJson = typeof opts.fetchJson === "function" ? opts.fetchJson : defaultFetchJson;
this.loadImage = typeof opts.loadImage === "function" ? opts.loadImage : defaultLoadImage;
this.loadTexture =
typeof opts.loadTexture === "function"
? opts.loadTexture
: (url, gl) => defaultLoadTexture(url, gl, this.loadImage);
this._switchSeq = 0;
this._mixSeq = 0;
this._activeOutfit = null;
this._activeTextures = new Map();
this._memoryBytes = 0;
}
_deleteTextureSafe(tex) {
if (tex && this.gl && typeof this.gl.deleteTexture === "function") {
this.gl.deleteTexture(tex);
}
}
_disposeRecords(records) {
const seen = new Set();
for (const rec of records) {
if (rec?.tex && !seen.has(rec.tex)) {
seen.add(rec.tex);
this._deleteTextureSafe(rec.tex);
}
}
}
_resolveOutfitAssetUrl(outfitId, relPath) {
const raw = String(relPath || "").trim();
if (!raw) return "";
if (isAbsoluteOrRootUrl(raw)) return raw;
return `${this.baseUrl}/outfits/${encodeURIComponent(outfitId)}/${raw.replace(/^\/+/, "")}`;
}
_resolveAccessorySpec(kind, spec) {
if (!spec) return null;
if (typeof spec === "string") {
const s = spec.trim();
if (!s) return null;
if (isAbsoluteOrRootUrl(s)) {
return { id: s, url: s };
}
if (s.includes("/")) {
return { id: s, url: joinUrl(this.baseUrl, s) };
}
const file = /\.[a-z0-9]+$/i.test(s) ? s : `${s}.webp`;
return { id: s, url: `${this.baseUrl}/accessories/${kind}/${file}` };
}
if (typeof spec === "object") {
const rawPath = spec.path || spec.atlas || spec.url || spec.id;
if (!rawPath) return null;
const base = this._resolveAccessorySpec(kind, String(rawPath));
if (!base) return null;
return {
...base,
id: spec.id || base.id,
anchorBone: spec.anchorBone,
bbox: spec.bbox,
uvRect: spec.uvRect,
position: spec.position,
tintColor: spec.tintColor,
};
}
return null;
}
async _loadTextureTask(url, extra, isStaleFn, stagedList) {
const loaded = await this.loadTexture(url, this.gl);
if (!loaded) {
throw new Error(`loadTexture returned empty result for ${url}`);
}
const premultiplied =
loaded.premultiplied === false || extra.premultiplied === false ? false : true;
const record = {
...extra,
tex: loaded.tex ?? null,
bytes: typeof loaded.bytes === "number" && Number.isFinite(loaded.bytes) ? loaded.bytes : 0,
width: loaded.width ?? 0,
height: loaded.height ?? 0,
image: loaded.image ?? null,
premultiplied,
url,
};
if (isStaleFn()) {
this._deleteTextureSafe(record.tex);
return null;
}
stagedList.push(record);
return record;
}
_collectOutfitTextureSpecs(outfitId, manifest, compatibleMixParts) {
const specs = [];
const frontAtlas = manifest.front?.atlas || "atlas_front.webp";
if (manifest.front) {
specs.push({
key: "front",
url: this._resolveOutfitAssetUrl(outfitId, frontAtlas),
required: true,
});
}
if (manifest.side) {
specs.push({
key: "side",
url: this._resolveOutfitAssetUrl(outfitId, manifest.side?.atlas || "atlas_side.webp"),
required: true,
});
}
if (manifest.keyPoses && typeof manifest.keyPoses === "object") {
const seenKpAtlas = new Set([frontAtlas]);
for (const kpEntry of Object.values(manifest.keyPoses)) {
const kpAtlas = kpEntry?.atlas || kpEntry?.path;
if (!kpAtlas || seenKpAtlas.has(kpAtlas)) continue;
seenKpAtlas.add(kpAtlas);
specs.push({
key: `kpAtlas:${kpAtlas}`,
url: this._resolveOutfitAssetUrl(outfitId, kpAtlas),
required: false,
});
}
}
const armVars = manifest.armVariants;
if (armVars && typeof armVars === "object" && armVars.variants && typeof armVars.variants === "object") {
for (const [poseKey, vEntry] of Object.entries(armVars.variants)) {
if (!vEntry || !vEntry.path || vEntry.keyPose) continue;
const url =
armVars.source === "base-bare"
? `${this.baseUrl}/base/arms/${String(vEntry.path).replace(/^\/+/, "")}`
: this._resolveOutfitAssetUrl(outfitId, vEntry.path);
const isStraightAlpha =
armVars.source === "base-bare" || /\.png(?:$|\?)/i.test(String(vEntry.path));
specs.push({
key: `armVar:${poseKey}`,
url,
premultiplied: !isStraightAlpha,
required: false,
});
}
}
for (const kind of ACCESSORY_CATEGORIES) {
const resolved = this._resolveAccessorySpec(kind, compatibleMixParts[kind]);
if (!resolved) continue;
specs.push({
key: `acc:${kind}`,
kind,
accMeta: resolved,
url: resolved.url,
required: false,
});
}
return specs;
}
_commitTextures(nextMap, nextBundle) {
const keepTex = new Set();
for (const rec of nextMap.values()) {
if (rec?.tex) keepTex.add(rec.tex);
}
const oldToDelete = [];
for (const oldRec of this._activeTextures.values()) {
if (oldRec?.tex && !keepTex.has(oldRec.tex)) {
oldToDelete.push(oldRec.tex);
}
}
let totalBytes = 0;
const countedTex = new Set();
for (const rec of nextMap.values()) {
if (rec?.tex && !countedTex.has(rec.tex)) {
countedTex.add(rec.tex);
totalBytes += rec.bytes || 0;
} else if (!rec?.tex) {
totalBytes += rec.bytes || 0;
}
}
this._activeOutfit = nextBundle;
this._activeTextures = nextMap;
this._memoryBytes = totalBytes;
for (const tex of new Set(oldToDelete)) {
this._deleteTextureSafe(tex);
}
}
async switchOutfit(outfitId, mixParts = {}) {
const seq = ++this._switchSeq;
this._mixSeq += 1;
let aborted = false;
const isStale = () => aborted || seq !== this._switchSeq;
const staged = [];
try {
const manifestUrl = `${this.baseUrl}/outfits/${encodeURIComponent(outfitId)}/outfit.json`;
const manifest = await this.fetchJson(manifestUrl);
if (isStale()) {
return { cancelled: true, activeOutfit: this._activeOutfit };
}
if (!manifest || typeof manifest !== "object") {
throw new Error(`Invalid outfit manifest at ${manifestUrl}`);
}
const { compatibleMixParts, compatReport } = validateMixPartsCompatibility(manifest, mixParts);
const specs = this._collectOutfitTextureSpecs(outfitId, manifest, compatibleMixParts);
const byUrl = new Map();
for (const sp of specs) {
if (!byUrl.has(sp.url)) {
byUrl.set(sp.url, {
url: sp.url,
entries: [sp],
required: sp.required,
premultiplied: sp.premultiplied !== false,
});
} else {
const g = byUrl.get(sp.url);
g.entries.push(sp);
g.required = g.required || sp.required;
if (sp.premultiplied === false) g.premultiplied = false;
}
}
const warnings = [];
const loadedByUrl = new Map();
await Promise.all(
[...byUrl.values()].map(async (group) => {
try {
const rec = await this._loadTextureTask(
group.url,
{ premultiplied: group.premultiplied },
isStale,
staged,
);
if (rec) loadedByUrl.set(group.url, rec);
} catch (err) {
if (group.required) {
aborted = true;
throw err;
}
warnings.push(err?.message || String(err));
}
}),
);
if (isStale()) {
this._disposeRecords(staged);
return { cancelled: true, activeOutfit: this._activeOutfit };
}
const nextTexMap = new Map();
const texturesObj = { accessories: {} };
for (const sp of specs) {
const rec = loadedByUrl.get(sp.url);
if (!rec) continue;
if (sp.kind) {
const accRecord = { ...rec, ...sp.accMeta };
nextTexMap.set(sp.key, accRecord);
texturesObj.accessories[sp.kind] = accRecord;
} else {
nextTexMap.set(sp.key, rec);
texturesObj[sp.key] = rec;
}
}
const resolvedId =
typeof manifest.id === "string" && /^o\d+/i.test(manifest.id) ? manifest.id : outfitId;
const nextBundle = {
id: resolvedId,
requestedId: outfitId,
manifest,
textures: texturesObj,
mixParts: { ...(mixParts || {}) },
compatibleMixParts,
accessoryCompat: compatReport,
warnings,
};
this._commitTextures(nextTexMap, nextBundle);
return nextBundle;
} catch (err) {
aborted = true;
this._disposeRecords(staged);
throw err;
}
}
async setMixParts(mixParts = {}) {
if (!this._activeOutfit) return null;
const switchSeq = this._switchSeq;
const mixSeq = ++this._mixSeq;
let aborted = false;
const isStale = () => aborted || switchSeq !== this._switchSeq || mixSeq !== this._mixSeq;
const staged = [];
try {
const manifest = this._activeOutfit.manifest;
const { compatibleMixParts, compatReport } = validateMixPartsCompatibility(manifest, mixParts);
const nextAccessories = {};
const loadedRecords = [];
for (const kind of ACCESSORY_CATEGORIES) {
const resolved = this._resolveAccessorySpec(kind, compatibleMixParts[kind]);
if (!resolved) continue;
const existing = this._activeTextures.get(`acc:${kind}`);
if (existing && existing.url === resolved.url && existing.tex) {
const reused = { ...existing, ...resolved };
nextAccessories[kind] = reused;
loadedRecords.push([`acc:${kind}`, reused]);
continue;
}
try {
const rec = await this._loadTextureTask(resolved.url, resolved, isStale, staged);
if (rec) {
nextAccessories[kind] = rec;
loadedRecords.push([`acc:${kind}`, rec]);
}
} catch {
}
}
if (isStale()) {
this._disposeRecords(staged);
return { cancelled: true, activeOutfit: this._activeOutfit };
}
const nextTexMap = new Map();
for (const [k, v] of this._activeTextures.entries()) {
if (!k.startsWith("acc:")) nextTexMap.set(k, v);
}
for (const [k, v] of loadedRecords) {
nextTexMap.set(k, v);
}
const nextBundle = {
...this._activeOutfit,
textures: {
...this._activeOutfit.textures,
accessories: nextAccessories,
},
mixParts: { ...(mixParts || {}) },
compatibleMixParts,
accessoryCompat: compatReport,
};
this._commitTextures(nextTexMap, nextBundle);
return nextBundle;
} catch (err) {
aborted = true;
this._disposeRecords(staged);
throw err;
}
}
getActiveOutfit() {
return this._activeOutfit;
}
getMemoryBytes() {
return this._memoryBytes;
}
getTextureCount() {
const uniq = new Set();
let untexturedCount = 0;
for (const rec of this._activeTextures.values()) {
if (rec?.tex) {
uniq.add(rec.tex);
} else if (rec) {
untexturedCount += 1;
}
}
return uniq.size + untexturedCount;
}
disposeAll() {
this._switchSeq += 1;
this._mixSeq += 1;
this._disposeRecords(this._activeTextures.values());
this._activeTextures.clear();
this._activeOutfit = null;
this._memoryBytes = 0;
}
}
return { ACCESSORY_CATEGORIES, BARE_LEG_MIN_SCORE, checkAccessoryCompatibility, validateMixPartsCompatibility, AssetManager };
})();
const { ACCESSORY_CATEGORIES, BARE_LEG_MIN_SCORE, checkAccessoryCompatibility, validateMixPartsCompatibility, AssetManager } = __mod_asset_loader_js;
const __mod_buddy25d_js = (() => {
const MIN_HEIGHT_PX = 160;
const MAX_HEIGHT_PX = 600;
const ASPECT_RATIO = CANVAS_W / CANVAS_H;
const HIT_MASK_W = 112;
const HIT_MASK_H = 164;
function clamp(v, min, max) {
if (!Number.isFinite(v)) return min;
return v < min ? min : v > max ? max : v;
}
function finiteOr(v, fallback = 0) {
return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
function extractImageRgba(image) {
if (!image) return null;
if (image.data && image.width > 0 && image.height > 0) {
return image;
}
const w = image.naturalWidth || image.width || 0;
const h = image.naturalHeight || image.height || 0;
if (w <= 0 || h <= 0) return null;
try {
let canvas = null;
if (typeof OffscreenCanvas !== "undefined") {
canvas = new OffscreenCanvas(w, h);
} else if (typeof document !== "undefined" && typeof document.createElement === "function") {
canvas = document.createElement("canvas");
canvas.width = w;
canvas.height = h;
}
const ctx = canvas?.getContext?.("2d", { willReadFrequently: true });
if (!ctx) return null;
ctx.drawImage(image, 0, 0, w, h);
return ctx.getImageData(0, 0, w, h);
} catch {
return null;
}
}
class Buddy25D {
constructor(containerEl, opts = {}) {
this.containerEl = containerEl || null;
this.baseUrl = String(opts.baseUrl ?? "/buddy25d").replace(/\/+$/, "");
this.engineMode =
opts.engineMode === "rig25d" || opts.engineMode === "video" || opts.engineMode === "hybrid"
? opts.engineMode
: "hybrid";
this.physicsScale = finiteOr(opts.physicsScale, 1.0);
this.clipEngines = opts.clipEngines && typeof opts.clipEngines === "object" ? { ...opts.clipEngines } : {};
this.autoLoop = opts.autoLoop !== false;
this._createElement =
typeof opts.createElement === "function"
? opts.createElement
: (tag) => (typeof document !== "undefined" && typeof document.createElement === "function" ? document.createElement(tag) : null);
this.heightPx = clamp(finiteOr(opts.heightPx, 300), MIN_HEIGHT_PX, MAX_HEIGHT_PX);
this.widthPx = Math.round(this.heightPx * ASPECT_RATIO);
this.canvasEl = null;
this.overlayEl = null;
this.videoEl = null;
this._setupDom();
this.animator = new BuddyAnimator();
this.animator.setEngineConfig({
engineMode: this.engineMode,
clipEngines: this.clipEngines,
availableVideos: {},
});
this.renderer =
opts.renderer ||
new WebGL2Renderer(this.canvasEl, {
overlayCanvas: this.overlayEl,
gl: opts.gl,
dpr: opts.dpr,
});
this.assetManager =
opts.assetManager ||
new AssetManager({
gl: this.renderer.gl || opts.gl,
baseUrl: this.baseUrl,
fetchJson: opts.fetchJson,
loadTexture: opts.loadTexture,
loadImage: opts.loadImage,
maxMemoryBytes: opts.maxMemoryBytes,
});
this.frontSkeleton = null;
this.sideSkeleton = null;
this.frontPhysics = null;
this.sidePhysics = null;
this._alphaMask = null;
this._gaze = { eyeX: 0, eyeY: 0 };
this._mouseWind = null;
this._paused = false;
this._destroyed = false;
this._rafId = null;
this._lastTickMs = 0;
this._fps = 60;
this._failedVideos = new Set();
this._activeVideoSrc = "";
this._activeVideoClip = null;
this._videoNeedsRestart = false;
this._videoFadeStarted = false;
this._videoFadeElapsedMs = 0;
this._videoCrossfadeMs = 90;
this._videoReadyOpaque = false;
this._activeRenderMode = "rig25d";
this._lastClip = "idle";
this._pendingParticleClip = null;
this._lastFrame = null;
this._initialOutfitId = opts.outfitId || null;
this._initialMixParts = opts.mixParts || {};
}
_setupDom() {
if (!this.containerEl) return;
if (this.containerEl.style) {
if (!this.containerEl.style.position) {
this.containerEl.style.position = "relative";
}
this.containerEl.style.width = `${this.widthPx}px`;
this.containerEl.style.height = `${this.heightPx}px`;
}
const canvas = this._createElement("canvas");
if (canvas) {
if (canvas.style) {
canvas.style.position = "absolute";
canvas.style.left = "0";
canvas.style.top = "0";
canvas.style.width = "100%";
canvas.style.height = "100%";
canvas.style.pointerEvents = "none";
canvas.style.opacity = "1";
canvas.style.transition = "opacity 90ms ease";
}
this.containerEl.appendChild?.(canvas);
this.canvasEl = canvas;
}
const overlay = this._createElement("canvas");
if (overlay) {
if (overlay.style) {
overlay.style.position = "absolute";
overlay.style.left = "0";
overlay.style.top = "0";
overlay.style.width = "100%";
overlay.style.height = "100%";
overlay.style.pointerEvents = "none";
}
this.containerEl.appendChild?.(overlay);
this.overlayEl = overlay;
}
}
_ensureVideoEl() {
if (this.videoEl) return this.videoEl;
if (!this.containerEl) return null;
const video = this._createElement("video");
if (!video) return null;
video.muted = true;
video.playsInline = true;
video.autoplay = false;
video.preload = "auto";
if (video.style) {
video.style.position = "absolute";
video.style.left = "0";
video.style.bottom = "0";
video.style.width = "100%";
video.style.height = "100%";
video.style.objectFit = "contain";
video.style.objectPosition = "center 95%";
video.style.transformOrigin = "center 95%";
video.style.transform = "scaleX(1)";
video.style.opacity = "0";
video.style.pointerEvents = "none";
video.style.transition = "opacity 90ms ease";
}
const onError = () => {
if (this._activeVideoClip) {
this._failedVideos.add(this._activeVideoClip);
}
this._hideVideoLayer();
this._activeRenderMode = "rig25d";
};
const onReady = () => {
if (this._destroyed || !this._activeVideoClip || this._failedVideos.has(this._activeVideoClip)) {
return;
}
if (!this._videoFadeStarted) {
this._videoFadeStarted = true;
this._videoFadeElapsedMs = 0;
}
if (video.style) video.style.opacity = "1";
};
video.addEventListener?.("error", onError);
video.addEventListener?.("canplay", onReady);
video.addEventListener?.("playing", onReady);
this._videoListeners = { onError, onReady };
this.containerEl.appendChild?.(video);
this.videoEl = video;
return video;
}
_hideVideoLayer() {
if (this.videoEl) {
if (this.videoEl.style) this.videoEl.style.opacity = "0";
this.videoEl.pause?.();
}
if (this.canvasEl?.style) {
this.canvasEl.style.opacity = "1";
}
this._activeVideoClip = null;
this._videoNeedsRestart = true;
this._videoFadeStarted = false;
this._videoFadeElapsedMs = 0;
this._videoReadyOpaque = false;
}
async init() {
if (this._destroyed) return;
this.renderer.init();
if (!this.assetManager.gl && this.renderer.gl) {
this.assetManager.gl = this.renderer.gl;
}
this.setSize(this.heightPx);
if (this._initialOutfitId) {
await this.setOutfit(this._initialOutfitId, this._initialMixParts);
}
if (this.autoLoop) {
this._startLoop();
}
}
_startLoop() {
if (this._rafId !== null || typeof requestAnimationFrame !== "function") return;
this._lastTickMs = typeof performance !== "undefined" ? performance.now() : Date.now();
const tick = (now) => {
if (this._destroyed) return;
const tMs = typeof now === "number" ? now : Date.now();
const rawDt = Math.max(0.001, (tMs - this._lastTickMs) / 1000);
this._lastTickMs = tMs;
if (!this._paused) {
this._fps = this._fps * 0.9 + Math.min(120, 1 / rawDt) * 0.1;
this.step(Math.min(0.05, rawDt));
}
this._rafId = requestAnimationFrame(tick);
};
this._rafId = requestAnimationFrame(tick);
}
_stopLoop() {
if (this._rafId !== null && typeof cancelAnimationFrame === "function") {
cancelAnimationFrame(this._rafId);
}
this._rafId = null;
}
async setOutfit(outfitId, mixParts = {}) {
if (this._destroyed) return null;
const bundle = await this.assetManager.switchOutfit(outfitId, mixParts);
if (!bundle || bundle.cancelled || this._destroyed) {
return bundle;
}
const manifest = bundle.manifest;
this._failedVideos.clear();
this._activeVideoSrc = "";
this._hideVideoLayer();
this.frontSkeleton = new SkeletonRuntime(manifest.front || { bones: [] }, manifest.poseMode);
this.sideSkeleton = new SkeletonRuntime(manifest.side || { bones: [] }, manifest.poseMode);
this.frontPhysics = new SpringPhysics(manifest.front?.springs || []);
this.frontPhysics.setIntensity(this.physicsScale);
this.sidePhysics = new SpringPhysics(manifest.side?.springs || []);
this.sidePhysics.setIntensity(this.physicsScale);
this.animator.setEngineConfig({
engineMode: this.engineMode,
clipEngines: { ...(manifest.clipEngines || {}), ...this.clipEngines },
availableVideos: manifest.videos || {},
availableKeyPoses: manifest.keyPoses || {},
});
this.renderer.uploadOutfitMeshes(manifest);
const frontImgRgba = extractImageRgba(bundle.textures?.front?.image);
this._alphaMask = buildAlphaHitMaskFromSlots(
manifest.front?.slots || [],
CANVAS_W,
CANVAS_H,
HIT_MASK_W,
HIT_MASK_H,
frontImgRgba,
);
this.renderer.emitParticles("outfit-sparkle", 560, 760, 24);
return bundle;
}
async setMixParts(mixParts = {}) {
if (this._destroyed) return null;
return this.assetManager.setMixParts(mixParts);
}
setEngineMode(mode) {
if (mode !== "hybrid" && mode !== "rig25d" && mode !== "video") return;
this.engineMode = mode;
const manifest = this.assetManager.getActiveOutfit()?.manifest;
this.animator.setEngineConfig({
engineMode: this.engineMode,
clipEngines: { ...(manifest?.clipEngines || {}), ...this.clipEngines },
availableVideos: manifest?.videos || {},
availableKeyPoses: manifest?.keyPoses || {},
});
if (mode === "rig25d") {
this._hideVideoLayer();
}
}
play(clip, opts = {}) {
if (this._destroyed) return;
this._lastClip = clip;
this.animator.play(clip, opts);
this._pendingParticleClip = this.animator.currentClip;
this._videoNeedsRestart = true;
this._videoFadeStarted = false;
this._videoFadeElapsedMs = 0;
this._videoReadyOpaque = false;
const routing = this.animator._resolveEngineRouting?.(this.animator.currentClip);
if (routing) {
this._syncVideoOverlay(routing, 0);
}
}
_resolveVideoUrl(outfitId, videoClip, manifest, renderMode) {
if (!videoClip) return null;
const entry = manifest?.videos?.[videoClip];
if (typeof entry === "string" && entry.trim()) {
return `${this.baseUrl}/outfits/${encodeURIComponent(outfitId)}/${entry.replace(/^\/+/, "")}`;
}
if (entry && typeof entry === "object" && typeof entry.path === "string" && entry.path.trim()) {
return `${this.baseUrl}/outfits/${encodeURIComponent(outfitId)}/${entry.path.replace(/^\/+/, "")}`;
}
if (renderMode === "legacy-video") {
return `${this.baseUrl}/videos/${encodeURIComponent(videoClip)}.webm`;
}
return null;
}
_syncVideoOverlay(frame, dtSec = 0) {
const bundle = this.assetManager.getActiveOutfit();
const manifest = bundle?.manifest;
const outfitId = bundle?.id || "";
const wantsVideo = frame.renderMode === "video" || frame.renderMode === "legacy-video";
const clipKey = frame.videoClip;
if (!wantsVideo || !clipKey || this._failedVideos.has(clipKey)) {
this._hideVideoLayer();
this._activeRenderMode = "rig25d";
return { renderMode: "rig25d", videoReadyOpaque: false };
}
const videoUrl = this._resolveVideoUrl(outfitId, clipKey, manifest, frame.renderMode);
if (!videoUrl) {
this._hideVideoLayer();
this._activeRenderMode = "rig25d";
return { renderMode: "rig25d", videoReadyOpaque: false };
}
const video = this._ensureVideoEl();
if (!video) {
this._activeRenderMode = "rig25d";
return { renderMode: "rig25d", videoReadyOpaque: false };
}
const cfMs = Number.isFinite(frame.videoCrossfadeMs) ? frame.videoCrossfadeMs : 90;
this._videoCrossfadeMs = cfMs;
this._activeVideoClip = clipKey;
if (video.style) {
video.style.transition = `opacity ${cfMs}ms ease`;
video.style.transform = frame.videoMirrorX ? "scaleX(-1)" : "scaleX(1)";
}
video.loop = Boolean(this.animator.loop);
const srcChanged = this._activeVideoSrc !== videoUrl;
const shouldRestart = srcChanged || this._videoNeedsRestart;
if (srcChanged) {
this._activeVideoSrc = videoUrl;
video.src = videoUrl;
}
if (shouldRestart) {
this._videoNeedsRestart = false;
this._videoFadeStarted = false;
this._videoFadeElapsedMs = 0;
this._videoReadyOpaque = false;
video.currentTime = 0;
if (video.style) video.style.opacity = "0";
if (this.canvasEl?.style) this.canvasEl.style.opacity = "1";
}
if (shouldRestart || (video.paused !== false && !video.ended)) {
try {
const playRes = video.play?.();
if (playRes && typeof playRes.catch === "function") {
playRes.catch(() => {
this._failedVideos.add(clipKey);
this._hideVideoLayer();
this._activeRenderMode = "rig25d";
});
}
} catch {
this._failedVideos.add(clipKey);
this._hideVideoLayer();
this._activeRenderMode = "rig25d";
return { renderMode: "rig25d", videoReadyOpaque: false };
}
}
let videoReadyOpaque = false;
if (video.readyState >= 2) {
if (!this._videoFadeStarted) {
this._videoFadeStarted = true;
this._videoFadeElapsedMs = 0;
} else {
this._videoFadeElapsedMs += Math.max(0, dtSec) * 1000;
}
if (video.style) video.style.opacity = "1";
if (this._videoFadeElapsedMs >= cfMs) {
videoReadyOpaque = true;
if (this.canvasEl?.style) this.canvasEl.style.opacity = "0";
} else if (this.canvasEl?.style) {
this.canvasEl.style.opacity = "1";
}
} else {
this._videoFadeStarted = false;
this._videoFadeElapsedMs = 0;
if (video.style) video.style.opacity = "0";
if (this.canvasEl?.style) this.canvasEl.style.opacity = "1";
}
this._videoReadyOpaque = videoReadyOpaque;
this._activeRenderMode = frame.renderMode;
return { renderMode: frame.renderMode, videoReadyOpaque };
}
setSize(heightPx) {
this.heightPx = clamp(finiteOr(heightPx, 300), MIN_HEIGHT_PX, MAX_HEIGHT_PX);
this.widthPx = Math.round(this.heightPx * ASPECT_RATIO);
if (this.containerEl?.style) {
this.containerEl.style.width = `${this.widthPx}px`;
this.containerEl.style.height = `${this.heightPx}px`;
}
this.renderer.resize(this.widthPx, this.heightPx);
}
setGlobalCursor(nx, ny, vx = 0, vy = 0) {
const safeNx = finiteOr(nx, 0);
const safeNy = finiteOr(ny, 0);
this._gaze = {
eyeX: clamp(safeNx, -1, 1),
eyeY: clamp(safeNy, -1, 1),
};
this._mouseWind = {
x: CANVAS_W * 0.5 + safeNx * (CANVAS_W * 0.5),
y: CANVAS_H * 0.5 + safeNy * (CANVAS_H * 0.5),
vx: finiteOr(vx, 0),
vy: finiteOr(vy, 0),
};
}
_computeLiveZones(skeleton, flipX = false) {
if (!skeleton) return {};
const projectX = (wx) => (flipX ? CANVAS_W - wx : wx);
const zones = {};
const headPos = skeleton.getBoneWorldPos?.("head") || skeleton.getBoneWorldPos?.("side_head");
if (headPos) {
zones.head = { cx: projectX(headPos.x), cy: headPos.y - 35, r: 120 };
}
const facePos = skeleton.getBoneWorldPos?.("face_anchor") || headPos;
if (facePos) {
const fx = projectX(facePos.x);
const fy = facePos.y + 15;
zones.cheek = [
{ cx: fx - 42, cy: fy, r: 40 },
{ cx: fx + 42, cy: fy, r: 40 },
];
}
const tailPos =
skeleton.getBoneWorldPos?.("tail_2") ||
skeleton.getBoneWorldPos?.("tail_1") ||
skeleton.getBoneWorldPos?.("side_tail_2");
if (tailPos) {
zones.tail = { cx: projectX(tailPos.x), cy: tailPos.y, r: 95 };
}
return zones;
}
hitTest(localX, localY) {
if (!this._alphaMask || this.widthPx <= 0 || this.heightPx <= 0) {
return { hit: false, zone: null };
}
if (!Number.isFinite(localX) || !Number.isFinite(localY)) {
return { hit: false, zone: null };
}
const mx = (localX / this.widthPx) * this._alphaMask.w;
const my = (localY / this.heightPx) * this._alphaMask.h;
const sk = this._lastFrame?.view === "side" && this.sideSkeleton ? this.sideSkeleton : this.frontSkeleton;
const rawZones = this._computeLiveZones(sk, Boolean(this._lastFrame?.flipX));
const sx = this._alphaMask.w / CANVAS_W;
const sy = this._alphaMask.h / CANVAS_H;
const mapCircle = (c) => ({ cx: c.cx * sx, cy: c.cy * sy, r: c.r * sx });
const maskZones = {};
for (const [k, v] of Object.entries(rawZones)) {
maskZones[k] = Array.isArray(v) ? v.map(mapCircle) : mapCircle(v);
}
return evaluateHitAndZones(mx, my, this._alphaMask, maskZones);
}
setDebugOverlay(cfg) {
this.renderer.setDebugOverlay(cfg);
}
setPhysicsScale(v) {
this.physicsScale = clamp(finiteOr(v, 1.0), 0, 2);
this.frontPhysics?.setIntensity(this.physicsScale);
this.sidePhysics?.setIntensity(this.physicsScale);
}
setPaused(paused) {
this._paused = Boolean(paused);
}
step(dt = 1 / 60) {
if (this._destroyed) return null;
const safeDt = typeof dt === "number" && Number.isFinite(dt) && dt >= 0 ? dt : 1 / 60;
const frame = this.animator.update(safeDt, this._gaze);
const { renderMode: effectiveMode, videoReadyOpaque } = this._syncVideoOverlay(frame, safeDt);
const isSide = frame.view === "side" && this.sideSkeleton && this.sideSkeleton.boneCount > 0;
const activeSk = isSide ? this.sideSkeleton : this.frontSkeleton;
const activePhys = isSide ? this.sidePhysics : this.frontPhysics;
let springOffsets = {};
if (activePhys && activeSk) {
springOffsets = activePhys.step(
safeDt,
activeSk,
{ ax: frame.turnImpulseX, ay: 0 },
this._mouseWind,
);
}
if (this._mouseWind) {
this._mouseWind.vx *= 0.85;
this._mouseWind.vy *= 0.85;
if (Math.hypot(this._mouseWind.vx, this._mouseWind.vy) < 1) {
this._mouseWind = null;
}
}
if (activeSk) {
activeSk.setParams(frame.params);
activeSk.applyPose({ ...frame.boneDeltas, ...springOffsets }, frame.boneTranslations);
activeSk.solveWorldMatrices();
}
if (this._pendingParticleClip === frame.clip) {
this._pendingParticleClip = null;
if (frame.particleEffect) {
this.renderer.emitParticles(frame.particleEffect, 560, 280, 7);
}
}
this.renderer.stepParticles(safeDt);
const bundle = this.assetManager.getActiveOutfit();
const zones = this._computeLiveZones(activeSk, frame.flipX);
this.renderer.renderFrame({
...frame,
renderMode: effectiveMode,
videoReadyOpaque,
outfit: bundle?.manifest || null,
textures: bundle?.textures || null,
mixParts: bundle?.compatibleMixParts || {},
skeleton: activeSk,
frontSkeleton: this.frontSkeleton,
sideSkeleton: this.sideSkeleton,
zones,
});
this._lastFrame = {
...frame,
renderMode: effectiveMode,
springOffsets,
};
return this._lastFrame;
}
getStats() {
return {
textureCount: this.assetManager.getTextureCount(),
memoryBytes: this.assetManager.getMemoryBytes(),
triangles: this.renderer.lastTriangleCount || 0,
fps: Math.round(this._fps),
renderMode: this._activeRenderMode,
outfitId: this.assetManager.getActiveOutfit()?.id || null,
};
}
destroy() {
if (this._destroyed) return;
this._destroyed = true;
this._stopLoop();
if (this.videoEl) {
this.videoEl.pause?.();
if (this._videoListeners) {
this.videoEl.removeEventListener?.("error", this._videoListeners.onError);
this.videoEl.removeEventListener?.("canplay", this._videoListeners.onReady);
this.videoEl.removeEventListener?.("playing", this._videoListeners.onReady);
}
this.videoEl.remove?.();
this.videoEl = null;
}
this.canvasEl?.remove?.();
this.overlayEl?.remove?.();
this.canvasEl = null;
this.overlayEl = null;
this.renderer.dispose();
this.assetManager.disposeAll();
}
}
if (typeof window !== "undefined") {
window.Buddy25D = Buddy25D;
}
return { Buddy25D };
})();
const { Buddy25D } = __mod_buddy25d_js;
Buddy25D.SkeletonRuntime = SkeletonRuntime;
Buddy25D.SpringPhysics = SpringPhysics;
Buddy25D.BuddyAnimator = BuddyAnimator;
Buddy25D.WebGL2Renderer = WebGL2Renderer;
Buddy25D.AssetManager = AssetManager;
Buddy25D.evaluateHitAndZones = evaluateHitAndZones;
Buddy25D.buildAlphaHitMask = buildAlphaHitMask;
Buddy25D.buildAlphaHitMaskFromSlots = buildAlphaHitMaskFromSlots;
Buddy25D.checkAccessoryCompatibility = checkAccessoryCompatibility;
globalScope.Buddy25D = Buddy25D;
if (typeof window !== "undefined") { window.Buddy25D = Buddy25D; }
})(typeof globalThis !== "undefined" ? globalThis : this);
