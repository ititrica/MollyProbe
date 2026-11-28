import type { Protocol } from '../shared/types';
/** The array parser requires a complete numeric answer. Behavioral probes may
 * legitimately terminate at their published token cap or return an Anthropic
 * structured refusal. Recover ONLY explicit terminal outcomes, never EOF errors. */
export function recoverEngineCompletion(error:unknown,protocol:Protocol) {
  const details=(error as {completionDetails?:{text?:unknown;finish?:string;terminal?:boolean;responseModel?:string;usage?:Record<string,number>}})?.completionDetails;
  if(!details?.terminal||typeof details.text!=='string')return null;
  const nativeRefusal=protocol==='anthropic'&&details.finish==='refusal'&&details.text==='';
  const capped=['length','max_tokens','max_output_tokens'].includes(details.finish??'')&&!!details.text.trim();
  const textRefusal=details.finish==='refusal'&&!!details.text.trim();
  if(!nativeRefusal&&!capped&&!textRefusal)return null;
  return {reply:{text:details.text,responseModel:details.responseModel,usage:details.usage},nativeRefusal,truncated:capped};
}
