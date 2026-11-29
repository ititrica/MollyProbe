import { t } from "../lib/i18n";
import { useEffect, useState } from "react";
import { Download, ChevronDown, Check, CircleHelp } from "lucide-react";
import { Alert } from "panelui-web/alert";
import { Badge } from "panelui-web/badge";
import { Button } from "panelui-web/button";
import { Card } from "panelui-web/card";
import { Stat } from "panelui-web/stat";
import { lmClassName } from "../../shared/lm-identity";
import { intelligenceNames } from "../../shared/assessment";
import { jobStates, historyResults } from "../../shared/jobs";
import type { Run } from "../../shared/types";
import { date, download, score } from "../lib/api";

const verdictNames = {
  match: "支持所选模型",
  mismatch: "指向其他候选",
  insufficient: "证据不足",
};
const statusNames = {
  ready: "待开始",
  running: "采样中",
  completed: "已完成",
  cancelled: "已停止",
};
export default function Report({
  run,
  demo = false,
}: {
  run: Run;
  onUpdate?: (run: Run) => void;
  demo?: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [allCandidates, setAllCandidates] = useState(false);
  const [visible, setVisible] = useState(12);
  const fingerprint = run.fingerprint;
  const assessment = run.status === "completed" ? run.assessment : undefined;
  const ranked = run.reviewStatus === "approved" && !!run.assessment && run.mode !== "quick";
  const isLm = run.packageId === "ikaleio/lm-detector";
  const isEngine = run.packageId === "Bazaarlinkorg/LLMprobe-engine";
  const isAig = run.packageId === "Tencent/AI-Infra-Guard/api_checker";
  const usesArrays = isLm || isAig;
  const candidates = Object.entries(fingerprint?.matches || {}).sort(
    (a, b) => b[1] - a[1],
  );

  useEffect(() => {
    setExpanded(null);
    setVisible(12);
    setAllCandidates(false);
  }, [run.id]);

  function exportReport() {
    download(
      {
        ...run,
        demo,
        notice:
          isAig ? "Tencent AI-Infra-Guard · Apache-2.0; PAMELA · CC BY 4.0; GSM8K / lm-detector · MIT. Sampling and aggregate policy adapted by MollyProbe." : isEngine ? "LLMprobe-engine · AGPL-3.0. Reference-relative evidence, not identity probability." : isLm ? t("LM Fingerprint Detector · MIT。置信度仅用于参考库内比较。") : t("历史 meow 指纹，PolyForm Noncommercial 1.0.0。"),
      },
      `MollyProbe-${run.id}.json`,
    );
  }

  const verdict = fingerprint?.verdict ?? "insufficient";
  const verdictTone =
    verdict === "match"
      ? "success"
      : verdict === "mismatch"
        ? "destructive"
        : "neutral";

  return (
    <Card as="section" className="mt-6 overflow-hidden">
      <Card.Header className="border-b border-border py-4.5">
        <Card.Title as="h2">{run.providerName}</Card.Title>
        <Card.Description className="font-mono text-xs">
          {run.model}
        </Card.Description>
        <Card.Action>
          <Badge
            dot={run.status === "running" ? "pulse" : true}
            variant={
              demo
                ? "warning"
                : run.status === "completed"
                  ? "success"
                  : "secondary"
            }
          >
            {demo ? t("示例数据") : (run.queueState ? t(jobStates[run.queueState]) : t(statusNames[run.status]))}
          </Badge>
        </Card.Action>
      </Card.Header>

      <Card.Content className="space-y-6 pt-6">
        {assessment && <div className="grid gap-3 sm:grid-cols-3" aria-label={t("检测结论")}>
          {[
            {label:"综合结果",result:assessment.overall,text:historyResults[assessment.overall]},
            {label:"模型一致性",result:assessment.identity,text:historyResults[assessment.identity]},
            {label:"智力检测",result:assessment.intelligence,text:intelligenceNames[assessment.intelligence]},
          ].map(item=><div key={item.label} className="flex items-center justify-between gap-3 rounded-lg border border-border px-4 py-3">
            <span className="text-sm">{t(item.label)}</span><span className="result-pill" data-result={item.result}>{t(item.text)}</span>
          </div>)}
        </div>}
        <div className="grid grid-cols-1 divide-y divide-border rounded-xl border border-border bg-muted/35 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
          <div className="p-5">
            <Stat.Content>
              <Stat.Label>{t("所选模型匹配度")}</Stat.Label>
              <Stat.Value size="md" className="tabular-nums">
                {score(run.consistencyScore)}
                {run.consistencyScore !== null && <Stat.Unit>/ 100</Stat.Unit>}
              </Stat.Value>
            </Stat.Content>
          </div>
          <div className="p-5">
            <Stat.Content>
              <Stat.Label>{t("有效样本")}</Stat.Label>
              <Stat.Value size="md" className="tabular-nums">
                {fingerprint?.valid_samples ?? 0}
                <Stat.Unit>/ {fingerprint?.planned_samples ?? (run.mode ? 3 : run.total)}</Stat.Unit>
              </Stat.Value>
            </Stat.Content>
          </div>
          <div className="p-5">
            <Stat.Content>
              <Stat.Label>{t("平均请求耗时")}</Stat.Label>
              <Stat.Value size="md" className="tabular-nums">
                {run.averageLatencyMs === null
                  ? "—"
                  : (run.averageLatencyMs / 1000).toFixed(2)}
                <Stat.Unit>{t("秒")}</Stat.Unit>
              </Stat.Value>
            </Stat.Content>
          </div>
        </div>

        {!isAig && run.mode && run.mode !== "quick" && <div className="flex items-baseline justify-between rounded-xl border border-border px-5 py-3">
          <span className="text-sm">{t("能力与格式检查")}</span><strong>{run.quality?.passed ?? 0} / {run.quality?.total ?? 0}{t("项通过")}</strong>
        </div>}
        {run.aig && <div className="rounded-xl border border-border px-5 py-3 text-sm space-y-3">
          <div className="flex items-baseline justify-between gap-3"><span>GSM8K · 20</span><strong>{run.aig.intelligence.passed} / {run.aig.intelligence.total}</strong></div>
          <p className="text-xs text-muted-foreground">{t("数学推理正确率不等于完整智力评估或官方模型降智证明。")}</p>
          <details><summary>{t("多语言指纹候选")}</summary><div className="mt-3 space-y-2">
            {run.aig.pamela.ranked.slice(0,5).map(row=><div key={row.model} className="flex justify-between gap-4"><span className="break-all">{row.model}</span><span className="shrink-0 tabular-nums" title={t("平均分布散度")}>{row.divergence.toFixed(4)}</span></div>)}
          </div></details>
          {([...run.aig.audit.checks,...run.aig.signature.checks].length>0)&&<details><summary>{t("中转审计")}</summary><div className="mt-3 space-y-3">
            {[...run.aig.audit.checks,...run.aig.signature.checks].map((check,i)=><div key={i} className="flex items-start justify-between gap-4"><div><span>{check.name}</span><p className="text-xs text-muted-foreground mt-1">{check.detail}</p></div><Badge variant={check.passed===null?'secondary':check.passed?'success':'destructive'}>{t(check.passed===null?'数据不足':check.passed?'通过':'未通过')}</Badge></div>)}
          </div></details>}
        </div>}
        {run.identity && <div className="rounded-xl border border-border px-5 py-3 text-sm space-y-2">
          <div className="flex justify-between gap-3"><span>LLMprobe-engine</span><span>{run.identity.family ?? "—"}</span></div>
          <div className="flex justify-between gap-3"><span>{t("固有知识探针")}</span><span>{run.identity.referenceModels ? t("{0} 个参考模型",{0:run.identity.referenceModels}) : t("参考数据不可用")}</span></div>
          <div className="flex justify-between gap-3"><span>{t("分布指纹")}</span><span>{run.identity.v3h?.strongPass ? t("通过判定阈值") : run.identity.v3h?.policy ? t("证据不足") : t("无适用基准")}</span></div>
          <div className="flex justify-between gap-3"><span>{t("智力基准通过项")}</span><span>{run.identity.degradation.passed} / {run.identity.degradation.total} · {t({healthy:"正常",degraded:"降智风险",failed:"未通过",insufficient:"数据不足"}[run.identity.degradation.status])}</span></div>
        </div>}
        {run.benchmark && <div className="rounded-xl border border-border px-5 py-3 space-y-1">
          <div className="flex items-baseline justify-between gap-3 text-sm"><span>{t("基准评分范围")}</span>
            <strong>{run.benchmark.low}–{run.benchmark.high} / 100</strong></div>
          <p className="text-xs text-muted-foreground">{t("{0} 项已评分 · {1} 项待评审 · {2} 项行为观察",{0:run.benchmark.graded,1:run.benchmark.ungraded,2:run.benchmark.observed})}</p>
        </div>}
        <Alert variant="plain" tone={verdictTone}>
          <Alert.Icon />
          <Alert.Title>{assessment ? t("模型一致性") + " · " : ""}{(isLm || isEngine || isAig) && fingerprint?.model ? (verdict === "insufficient" ? t("首位候选") : t(verdictNames[verdict])) + " · " + lmClassName(fingerprint.model) : t(verdictNames[verdict])}</Alert.Title>
          <Alert.Description>{run.evidence}</Alert.Description>
        </Alert>

        {usesArrays && !candidates.length && !!fingerprint?.ranking?.length && (
          <p className="text-sm text-muted-foreground">{t("候选排序：")}{fingerprint.ranking.slice(0, 5).map(lmClassName).join(" · ")}</p>
        )}
        {candidates.length > 0 && (
          <div className="space-y-3.5 border-t border-border pt-6">
            <h3 className="text-sm font-semibold text-foreground">{t("候选匹配度")}</h3>
            <div className="space-y-2.5">
              {(usesArrays && !allCandidates ? candidates.slice(0, 5) : candidates).map(([name, value]) => {
                const isClaimed = name === run.claimedModel;
                const pct = Math.min(100, Math.max(0, value * 100));
                return (
                  <div
                    key={name}
                    className={`grid grid-cols-[minmax(112px,176px)_minmax(0,1fr)_48px] items-center gap-3 rounded-lg px-2.5 py-2 text-xs sm:gap-4 sm:text-[13px] ${
                      isClaimed
                        ? "bg-brand-soft text-foreground"
                        : "text-muted-foreground"
                    }`}
                  >
                    <span className="truncate font-medium">
                      {name === "other_known_external" ? t("其他已知候选") : usesArrays ? lmClassName(name) : name}
                      {isClaimed ? t("（所选）") : ""}
                    </span>
                    <div className="h-2 overflow-hidden rounded-full bg-foreground/[0.08]">
                      <span
                        className={`block h-full rounded-full ${
                          isClaimed ? "bg-[#80b733]" : "bg-muted-foreground/45"
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <strong className="text-right font-semibold tabular-nums text-foreground">
                      {pct.toFixed(1)}
                    </strong>
                  </div>
                );
              })}
            </div>
            {usesArrays && candidates.length > 5 && (
              <Button type="button" size="sm" variant="ghost" aria-expanded={allCandidates} onClick={() => setAllCandidates(!allCandidates)}>
                {allCandidates ? t("收起候选") : t("查看全部 {0} 个候选", {0:candidates.length})}
              </Button>
            )}
            <p className="text-xs text-muted-foreground">
              {usesArrays ? t("置信度仅在参考库收录的候选之间比较。") : t("匹配度不是身份概率，各候选分数不要求合计为 100。")}
            </p>
          </div>
        )}

        <div className="space-y-3 border-t border-border pt-6">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-foreground">{t("采样记录")}</h3>
            <span className="font-mono text-xs tabular-nums text-muted-foreground">
              {run.completed} / {run.total}
            </span>
          </div>

          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border">
            {run.results.slice(0, visible).map((result, index) => {
              const observed = ["observed", "passed", "failed"].includes(
                result.status,
              );
              const key = `${result.probeId}-${index}`;
              const isOpen = expanded === key;
              return (
                <div key={key}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-3 bg-card px-4 py-3 text-left transition-colors hover:bg-muted/50"
                    onClick={() => setExpanded(isOpen ? null : key)}
                    aria-expanded={isOpen}
                  >
                    <span
                      className={`flex size-6 shrink-0 items-center justify-center rounded-full ${
                        observed
                          ? "bg-brand-soft text-brand-ink"
                          : result.status === "error"
                            ? "bg-destructive/10 text-destructive"
                            : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {observed ? (
                        <Check size={13} />
                      ) : (
                        <CircleHelp size={13} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-foreground">
                      {index + 1}. {result.name}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {result.skipped ? t("不适用") : result.status === "passed" ? t("通过") : result.status === "failed" ? t("未通过") : observed
                        ? t("已采集")
                        : result.status === "error"
                          ? t("请求失败")
                          : t("响应未知")}
                    </span>
                    <span className="hidden min-w-[52px] shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground sm:inline">
                      {(result.latencyMs / 1000).toFixed(2)} s
                    </span>
                    <ChevronDown
                      size={15}
                      className={`shrink-0 text-muted-foreground transition-transform duration-200 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                  {isOpen && (
                    <div className="space-y-3 border-t border-border/70 bg-muted/35 px-4 py-4 sm:pl-13">
                      <div>
                        <span className="text-xs font-medium text-muted-foreground">{t("响应")}</span>
                        <pre className="mt-1.5 max-h-72 overflow-auto rounded-lg border border-border bg-card p-3 text-xs leading-relaxed text-foreground">
                          {result.error || result.response || t("未收到可读文本")}
                        </pre>
                        {result.comparison && <p className="mt-2 text-xs text-muted-foreground">{result.comparison}</p>}
                      </div>
                      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
                        <span>{t("采样单元：")}{result.cellId || result.probeId}</span>
                        <span>{t("返回模型：")}{result.reportedModel || t("未提供")}</span>
                        <span>
                          Token：{result.inputTokens ?? t("未知")} /{" "}
                          {result.outputTokens ?? t("未知")}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {run.results.length > visible && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setVisible(visible + 24)}
            >{t("加载更多（剩余")}{run.results.length - visible}{t("条）")}</Button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-border pt-4 text-xs text-muted-foreground">
          <span>{date(run.createdAt)}{t("（北京时间）")}</span>
          <span className="font-mono" title={run.suiteVersion}>{t("指纹版本")}{run.suiteVersion}
          </span>
          <span className="tabular-nums">
            {run.inputTokens ?? "—"}{t("输入 /")}{run.outputTokens ?? "—"}{t("输出 Token")}</span>
        </div>

      </Card.Content>

      <Card.Footer variant="panel" className="flex-wrap justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="outline" size="sm" onClick={exportReport}>
            <Download size={14} />{t("导出 JSON")}</Button>
          {!demo && run.status === "completed" && <Badge variant={ranked ? "success" : "secondary"}>
            {ranked ? t("已计入榜单") : run.reviewStatus === "rejected" ? t("已撤回榜单") : t("未计入榜单")}
          </Badge>}
        </div>
        {!demo && (
          <span className="text-xs text-muted-foreground">
            {run.mode === "quick" || isLm ? t("快速测试结果不自动上榜。") : run.status === "completed" && !run.assessment ? t("旧版结果未计入当前榜单。") : run.reviewNote || (run.status === "completed" ? t("数据不足，未计入榜单。") : t("检测完成后自动审核。"))}
          </span>
        )}
      </Card.Footer>
    </Card>
  );
}
export function DemoReport() {
  const run: Run = {
    id: "example-report",
    providerName: t("示例中转站"),
    baseUrl: "https://relay.example.com/v1",
    model: "example-model",
    claimedModel: "example-model",
    protocol: "openai",
    suite: "quick",
    suiteVersion: "demo-only",
    baselineId: null,
    baselineName: t("仅演示报告结构"),
    status: "completed",
    reviewStatus: "private",
    reviewNote: "",
    createdAt: "2026-11-28T05:00:00Z",
    updatedAt: "2026-11-28T05:00:00Z",
    completedAt: "2026-11-28T05:00:00Z",
    total: 32,
    completed: 4,
    capabilityScore: null,
    consistencyScore: 64,
    averageLatencyMs: 1240,
    inputTokens: 221,
    outputTokens: 48,
    modelMatch: true,
    evidence:
      t("这是一份演示报告，数值与响应均为展示用途，未执行真实检测。示例中有效采样不足，因此不支持模型身份判断。"),
    locked: false,
    fingerprint: {
      verdict: "insufficient",
      model: null,
      claimed_model: "example-model",
      matches: { "example-model": 0.64, other_known_external: 0.42 },
      thresholds: { "example-model": 0.8 },
      reasons: ["demo_only", "samples_incomplete"],
      valid_samples: 3,
      planned_samples: 32,
      partial_samples: true,
      quality_status: "insufficient_valid_samples",
      scoring_version: "demo-only",
    },
    results: [
      {
        probeId: "demo-1",
        name: t("公开题目采样示意"),
        category: "consistency",
        status: "observed",
        response: t("此处展示模型的原始响应文本。"),
        expected: "",
        passed: false,
        latencyMs: 980,
        inputTokens: 50,
        outputTokens: 12,
        reportedModel: "example-model",
      },
      {
        probeId: "demo-2",
        name: t("公开题目采样示意"),
        category: "consistency",
        status: "observed",
        response: t("同一提示词的重复响应会被归入公开指纹定义的类别。"),
        expected: "",
        passed: false,
        latencyMs: 1240,
        inputTokens: 51,
        outputTokens: 8,
        reportedModel: "example-model",
      },
      {
        probeId: "demo-3",
        name: t("公开题目采样示意"),
        category: "consistency",
        status: "observed",
        response: t("样本与阈值共同决定支持、不支持或证据不足。"),
        expected: "",
        passed: false,
        latencyMs: 1580,
        inputTokens: 62,
        outputTokens: 18,
        reportedModel: "example-model",
      },
      {
        probeId: "demo-4",
        name: t("请求错误示意"),
        category: "consistency",
        status: "error",
        response: "",
        error: t("示例：上游请求失败，不计为有效指纹样本。"),
        expected: "",
        passed: false,
        latencyMs: 1160,
        inputTokens: null,
        outputTokens: null,
        reportedModel: null,
      },
    ],
  };
  return <Report run={run} demo />;
}
