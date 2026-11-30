import { t } from "../lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { lmClassName } from "../../shared/lm-identity";
import { maxSampleAttempts, type RunProgress, type SampleProgress } from "../../shared/types";
import type { DetectionMode } from "../../shared/jobs";
import { api, ApiError } from "../lib/api";
import { engineStages, modeStages } from '../../shared/detection-plan';
import { stageProgress } from "../lib/full-check-progress";
import { historyResults } from '../../shared/jobs';
import { intelligenceNames } from '../../shared/assessment';

import { useBloubBehavior } from "../lib/useBloubBehavior";
import { bloubOutcome } from "../lib/bloub-behavior";
import { BloubAvatar } from "./BloubAvatar";
import StatusMark, { type StatusMarkStatus } from "../components/StatusMark";

type Phase = "idle" | "submitting" | "queued" | "running" | "pausing" | "paused" | "match" | "mismatch" | "unknown";
const markStatus: Record<SampleProgress["state"], StatusMarkStatus> = {
  pending: "pending", requesting: "running", receiving: "running", retrying: "running",
  done: "done", error: "failed", stopped: "cancelled", skipped: "skipped",
};
const labels: Record<Phase, string> = {
  idle: "等待检测", submitting: "正在提交", queued: "排队中", running: "检测中",
  pausing: "正在暂停", paused: "已暂停",
  match: "匹配", mismatch: "不匹配", unknown: "无法确认",
};

function phaseOf(run: RunProgress): Phase {
  if (run.queueState === "pausing") return "pausing";
  if (run.queueState === "cancelled") return "paused";
  if (run.queueState === "queued") return "queued";
  if (run.queueState === "running") return "running";
  if (run.queueState === "completed") {
    const verdict = run.assessment?.overall ?? run.fingerprint?.verdict;
    if (verdict === "match" || verdict === "mismatch") return verdict;
  }
  return "unknown";
}

function sampleFraction(sample: SampleProgress) {
  if (!sample.expected || sample.expected <= 0) return undefined;
  return Math.max(0, Math.min(1, sample.received / sample.expected));
}

function sampleLabel(sample: SampleProgress, now: number) {
  const attempt = sample.attempt > 1 ? t(" · 第 {0} 次", {0:sample.attempt}) : "";
  const seconds = sample.startedAt ? Math.max(0,Math.floor((now-sample.startedAt)/1000)) : 0;
  const elapsed = seconds > 1 ? t(" · {0} 秒", {0:seconds}) : "";
  switch (sample.state) {
    case "pending": return t("等待测试");
    case "retrying": return t("准备重试 {0}/{1}", {0:sample.attempt,1:maxSampleAttempts});
    case "requesting": return t("等待响应") + attempt + elapsed;
    case "receiving": {
      const fraction = sampleFraction(sample);
      return fraction === undefined ? t("接收回答") + attempt + elapsed : Math.floor(fraction * 100) + "%" + attempt;
    }
    case "done": return t("测试完成");
    case "error": return t("采样失败") + attempt;
    case "skipped": return t("不适用");
    case "stopped": return t("已中断");
  }
}

export default function FingerprintSignal({ mode, runId, visible, submitting, pausing, onProgress }: {
  mode:DetectionMode; runId?: string; visible: boolean; submitting: boolean; pausing?:boolean; onProgress?:(run:RunProgress)=>void;
}) {
  const progressCallback=useRef(onProgress);
  progressCallback.current=onProgress;
  const [noticeStart, setNoticeStart] = useState<number>();
  const sawActive = useRef(false);
  const [run, setRun] = useState<RunProgress>();
  const [loadedRunId,setLoadedRunId]=useState<string>();
  const [readState, setReadState] = useState<"ok" | "retrying" | "gone">("ok");

  useEffect(() => {
    setNoticeStart(undefined);sawActive.current=false;setReadState('ok');
    if (!runId || !visible) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await api<RunProgress>("/api/runs/" + runId + "?view=progress", { signal: controller.signal });
        if (controller.signal.aborted) return;
        setRun(next);
        setLoadedRunId(runId);
        progressCallback.current?.(next);
        setReadState("ok");
        if (next.queueState === "queued" || next.queueState === "running" || next.queueState === "pausing") {
          sawActive.current = true;
          timer = setTimeout(refresh, next.queueState === "queued" ? 900 : 650);
        } else {
          // A newly observed finish gets the full animation. Restoring a finished
          // report uses its original time, so an old notification never replays.
          const start = sawActive.current ? Date.now() : Date.parse(next.completedAt ?? "");
          if (Number.isFinite(start)) setNoticeStart(previous => previous ?? Math.min(start, Date.now()));
          sawActive.current = false;
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          setReadState("gone");
          progressCallback.current?.({model:"",completed:0,completedAt:null,total:3,queueState:"cancelled"});
        } else {
          setReadState("retrying");
          timer = setTimeout(refresh, 3000);
        }
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [runId, visible]);

  const observed=runId&&loadedRunId===runId?run:undefined;
  const phase = pausing ? "pausing" : submitting ? "submitting" : readState === "gone" ? "unknown" : observed ? phaseOf(observed) : runId ? "queued" : "idle";
  const [now,setNow] = useState(() => Date.now());
  useEffect(() => {
    if (phase !== "running" || !visible) return;
    const timer = setInterval(() => setNow(Date.now()),1000);
    return () => clearInterval(timer);
  },[phase,visible]);
  const current = submitting || readState === "gone" ? undefined : observed;
  const samples = current?.sampling ?? [];
  const working = phase === "submitting" || phase === "queued" || phase === "running" || phase === "pausing";
  const expression = useBloubBehavior({active:working,visible,samples:current?.sampling,reconnecting:readState==="retrying",
    outcome:bloubOutcome(current),finishedAt:noticeStart});
  if (!visible) return null;
  const failures = current?.testResults?.reduce((sum, item) => sum + item.errors, 0) ?? samples.filter(s => s.state === "error").length;
  const fullCheck = (mode==='quick'?[]:samples).find(s => markStatus[s.state] === "running");
  const stages = modeStages[mode].map(stage => ({stage,...stageProgress(stage,current)}));
  const fingerprint = current?.fingerprint;
  const assessment=mode!=='quick'&&current?.queueState==='completed'?current.assessment:undefined;
  const candidate = fingerprint?.model ? lmClassName(fingerprint.model) : undefined;
  const resultDetail = candidate && !working && phase !== "paused"
    ? (fingerprint?.claimed_model ? candidate : t("所选模型未收录 · 库内首位 {0}", {0:candidate}))
    : current?.model;
  const detail = submitting ? "" : readState === "retrying" ? t("正在重新连接进度…") : readState === "gone" ? t("检测记录不可用")
    : current?.queueError || (phase === "queued" ? t("已提交，等待后端开始采样")
    : !working && failures ? t("{0} 项采样失败", {0:failures}) : resultDetail);
  return (
    <figure className="fingerprint-signal" data-phase={phase} aria-label={t("检测状态")}>
      <BloubAvatar mode={mode} working={working} expression={expression}
        result={phase === "match" || phase === "mismatch" || phase === "unknown" ? phase : undefined}
        noticeStart={current ? noticeStart : undefined}/>
      <figcaption>
        <div role="status" aria-live="polite" aria-atomic="true">
          <strong className="fingerprint-state">{t(assessment?historyResults[assessment.overall]:labels[phase])}</strong>
          {assessment ? <div className="detection-dimensions">
            <div><span>{t('模型一致性')}</span><span className="result-pill" data-result={assessment.identity}>{t(historyResults[assessment.identity])}</span></div>
            <div><span>{t('智力检测')}</span><span className="result-pill" data-result={assessment.intelligence}>{t(intelligenceNames[assessment.intelligence])}</span></div>
          </div> : detail && <p className="fingerprint-detail" title={detail}>{detail}</p>}
        </div>
        <ul className="sample-marks" data-mode={mode} aria-label={t("检测进度")}>
          {(mode==='quick'?[0,1,2]:[]).map(index => {
            const sample = samples[index];
            // Old reports may only have the overall verdict. A conclusive verdict requires all three.
            const fallback = phase === "match" || phase === "mismatch" ? "done" : "pending";
            const status = sample ? markStatus[sample.state] : fallback;
            const progress = sample?.state === "receiving" && sample.received > 0 ? sampleFraction(sample) : undefined;
            const caption = sample ? sampleLabel(sample,now) : status === "done" ? t("测试完成") : t("等待测试");
            return <li key={index} title={sample?.lastError || caption || undefined}>
              <StatusMark status={status} progress={progress} label={t("数组样本 {0}", {0:index+1})} size={19} fontSize={13}
                color={status === "running" ? "var(--brand-accent-ink)" : "var(--foreground)"}
                doneColor="var(--brand-accent-ink)" errorColor="var(--destructive)" strike={false}/>
              <small title={caption}>{caption}</small>
            </li>;
          })}
          {stages.map(({stage,status,progress}) => <li className="comprehensive-check" key={stage}>
            <StatusMark status={status} progress={progress} label={t(engineStages[stage])} size={19} fontSize={13}
              color={status === "running" ? "var(--brand-accent-ink)" : "var(--foreground)"}
              doneColor="var(--brand-accent-ink)" errorColor="var(--destructive)" strike={false}/>
            <small>{status === "skipped" ? t("不适用") : status === "done" ? t("测试完成") : status === "failed" ? t("采样失败") : status === "cancelled" ? t("已停止") : status === "pending" ? t("等待测试") : `${Math.floor((progress??0) * 100)}%`}</small>
          </li>)}
        </ul>
        {fullCheck && <p className="full-check-progress">
          {sampleLabel(fullCheck,now)}
        </p>}
        {runId && !submitting && readState !== "gone" && <Link className="fingerprint-report" to={"/reports/" + runId}>{t("查看报告")}</Link>}
      </figcaption>
    </figure>
  );
}
