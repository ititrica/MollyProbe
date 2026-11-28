// From jeremy-prt/bloub: expressions.ts, engine.ts, decor.ts and states.ts (MIT).
// Coordinates are in SVG units for a Bloub with a radius of 100.
import { capsulePath, EYE_H, EYE_SPLIT, EYE_W, eyePoses, type HeadGaze } from "./face";

type Eye = { w: number; h: number; tilt: number };
const eye = (w: number, h: number, tilt = 0): Eye => ({ w, h, tilt });
const pair = (w: number, h: number, tilt = 0): [Eye, Eye] => [eye(w, h, tilt), eye(w, h, -tilt)];

function project(gaze: HeadGaze, split: number, eyes: [Eye, Eye]) {
  return eyePoses(gaze, 100, split).map((pose, index) => {
    const { w, h, tilt } = eyes[index];
    const angle = tilt * Math.PI / 180;
    const cp = Math.cos(angle);
    const sp = Math.sin(angle);
    return {
      x: pose.x, y: pose.y, path: capsulePath(w * 100, h * 100),
      matrix: `matrix(${pose.a * cp + pose.c * sp},${pose.b * cp + pose.d * sp},${-pose.a * sp + pose.c * cp},${-pose.b * sp + pose.d * cp},0,0)`,
    };
  });
}

type ExpressionPose = { gaze:HeadGaze; split:number; eyes:[Eye,Eye] };
// Native EXPRESSIONS from b4bb3c1b5f93c7b87a2e8d620f667c4093d97749,
// src/bot/expressions.ts: attentif, confus, mefiant, blase.
// Only rest/settled retain MollyProbe's previously requested gaze.
const poses = {
  rest: {gaze:{yaw:-24,pitch:16,roll:-7},split:EYE_SPLIT,eyes:pair(EYE_W,EYE_H)},
  attentive: {gaze:{yaw:4,pitch:5,roll:-4},split:16,eyes:pair(.21,.44)},
  confused: {gaze:{yaw:-14,pitch:3,roll:8},split:16.5,eyes:[eye(.2,.44,-18),eye(.28,.17,14)]},
  skeptical: {gaze:{yaw:12,pitch:6,roll:-6},split:16,eyes:[eye(.21,.4),eye(.22,.15)]},
  bored: {gaze:{yaw:-22,pitch:2,roll:0},split:16,eyes:pair(.3,.12)},
  settled: {gaze:{yaw:0,pitch:-10,roll:0},split:EYE_SPLIT,eyes:pair(EYE_W,.46)},
} satisfies Record<string,ExpressionPose>;
export type BloubExpression = keyof typeof poses;

export type BloubGaze = 'left' | 'right' | 'down';
const gazes:Record<BloubGaze,HeadGaze>={
  left:{yaw:-28,pitch:0,roll:-3}, right:{yaw:28,pitch:0,roll:3}, down:{yaw:0,pitch:-22,roll:0},
};
export function faceWithGaze(expression:BloubExpression, gaze?:BloubGaze) {
  const pose=poses[expression];
  return project(gaze?{...gazes[gaze],roll:pose.gaze.roll}:pose.gaze,pose.split,pose.eyes);
}

export const notification = {
  // MollyProbe uses standalone symbols, with the original Bloub pop curve.
  x: 101, y: -108, holdMs: 2200, fadeMs: 380,
};
export function notificationPop(timeMs: number) {
  const p = Math.max(0, Math.min(1, timeMs / 450));
  return 1 + .14 * Math.sin(p * Math.PI) * (1 - p * .35);
}
