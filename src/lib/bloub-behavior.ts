import { recognitionResult, type HistoryResult } from '../../shared/jobs';
import type { RunProgress, SampleProgress } from '../../shared/types';
import type { BloubExpression } from '../vendor/bloub/expressions';

type Outcome = HistoryResult | 'failed' | 'cancelled';
export interface BloubActivity {
  active:boolean;
  samples?:SampleProgress[];
  reconnecting?:boolean;
  outcome?:Outcome;
  finishedAt?:number;
}
export interface BloubBehavior {
  active:boolean;
  expression:BloubExpression;
  baseline:'rest'|'settled';
  holdUntil:number;
  samples:Pick<SampleProgress,'state'|'attempt'>[];
  reconnecting:boolean;
}
const hold={confused:2400,skeptical:2800,bored:2400};
export function idleBehavior():BloubBehavior {
  return {active:false,expression:'rest',baseline:'rest',holdUntil:0,samples:[],reconnecting:false};
}
export function bloubOutcome(run?:RunProgress):Outcome|undefined {
  if(run?.queueState==='failed'||run?.queueState==='cancelled')return run.queueState;
  if(run?.queueState!=='completed')return undefined;
  if(run.assessment)return run.assessment.overall;
  const fingerprint=run.fingerprint;
  return recognitionResult(fingerprint?.verdict,fingerprint?.model,fingerprint?.valid_samples);
}

/** React once per sampling event. Terminal reactions use the finish timestamp,
 * so polling or revisiting an old result cannot replay them. */
export function advanceBloub(previous:BloubBehavior,input:BloubActivity,now:number):BloubBehavior {
  if(!input.active){
    const baseline=input.outcome?'settled':'rest';
    const reaction=input.outcome==='failed'?'bored':input.outcome==='mismatch'||input.outcome==='suspected'?'skeptical':undefined;
    const holdUntil=reaction&&input.finishedAt!==undefined?input.finishedAt+hold[reaction]:0;
    return {...idleBehavior(),baseline,expression:reaction&&now<holdUntil?reaction:baseline,holdUntil};
  }
  const samples=(input.samples??[]).map(({state,attempt})=>({state,attempt}));
  const before=previous.active?previous.samples:[];
  const failed=samples.some((sample,index)=>sample.state==='error'&&before[index]?.state!=='error');
  const retried=samples.some((sample,index)=>sample.attempt>1&&sample.attempt>(before[index]?.attempt??0));
  const reconnected=input.reconnecting&&(!previous.active||!previous.reconnecting);
  const baseline=previous.baseline;
  let expression=previous.active&&now<previous.holdUntil?previous.expression:baseline;
  let holdUntil=previous.active?previous.holdUntil:0;
  // Failure wins when concurrent samples fail and retry in the same snapshot.
  if(failed){expression='bored';holdUntil=now+hold.bored;}
  else if((retried||reconnected)&&!(expression==='bored'&&now<holdUntil)){
    expression='confused';holdUntil=now+hold.confused;
  }
  return {active:true,expression,baseline,holdUntil,samples,reconnecting:!!input.reconnecting};
}
