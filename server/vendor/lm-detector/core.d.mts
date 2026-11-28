import type { Protocol } from '../../../shared/types';
export interface Challenge { id: string; prompt: string; expected_count: number }
export function generateChallenges(count: number): Challenge[];
export function parseNumbers(text: string): number[];
export function decodeDetector(bytes: Uint8Array): object;
export function analyzeSharedOutputs(outputs: {text:string; expected_count:number}[], bank: object, artifact:object, options:{allowPartial:boolean}): {
  used_outputs:number; prediction:string; prediction_name:string; evidence:{reason:string}; method:string;
  results:{model:string; probability:number|null; score:number}[];
};
export function completionBody(config:{model:string;format:Protocol;stream:boolean;effort:string},prompt:string): Record<string,unknown>;
export function readCompletion(response:Response,format:Protocol,onText?:(text:string)=>void,onProgress?:undefined,maxNumbers?:number,meter?:{update(text:string):void;reasoning():void}):Promise<{text:string;responseModel?:string;usage?:Record<string,number>}>;
