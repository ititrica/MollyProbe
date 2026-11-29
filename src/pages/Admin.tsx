import { t, getLocale } from "../lib/i18n";
import { detectionNames } from "../../shared/jobs";
import { useEffect, useState, type FormEvent } from "react";
import { Alert } from "panelui-web/alert";
import { Badge } from "panelui-web/badge";
import { Button } from "panelui-web/button";
import { Card } from "panelui-web/card";
import { Dialog } from "panelui-web/dialog";
import { Field } from "panelui-web/field";
import { Input } from "panelui-web/input";
import { Kpi } from "panelui-web/kpi";
import { Select } from "panelui-web/select";
import { Spinner } from "panelui-web/spinner";
import { Table } from "panelui-web/table";
import { Tabs } from "panelui-web/tabs";
import { Textarea } from "panelui-web/textarea";
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ClipboardList,
  Database,
  Eye,
  FileCheck2,
  LogOut,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
  X,
} from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { AdminPasswordForm } from '../components/AdminPasswordForm';
import type {
  AdminOverview,
  FingerprintPackageInfo,
  Probe,
  Run,
  Session,
  SiteConfig,
} from "../../shared/types";

const categoryNames: Record<string, string> = {
  format: "格式遵循",
  reasoning: "逻辑推理",
  instruction: "指令遵循",
  context: "上下文检索",
  consistency: "重复一致性",
};
const reviewNames: Record<Run["reviewStatus"], string> = {
  private: "私人报告",
  pending: "待审核",
  approved: "已公开",
  rejected: "未通过审核",
};
const filterItems = [
  { value: "pending", label: "待审核" },
  { value: "approved", label: "已公开" },
  { value: "rejected", label: "未通过审核" },
  { value: "all", label: "全部记录" },
];
const date = (value: string) =>
  new Intl.DateTimeFormat(getLocale(), {
    timeZone: "Asia/Shanghai",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : t("请求未完成，请稍后重试。");
const score = (value: number | null) =>
  value === null ? "—" : `${Math.round(value)}%`;

export default function Admin() {
  const [session, setSession] = useState<Session | null>(null);
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [probes, setProbes] = useState<Probe[]>([]);
  const [baselines, setBaselines] = useState<FingerprintPackageInfo[]>([]);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<string | number>("reviews");
  const [filter, setFilter] = useState("pending");
  const [report, setReport] = useState<Run | null>(null);
  const [reviewNote, setReviewNote] = useState("");
  const [editing, setEditing] = useState<Probe | null>(null);
  const [config, setConfig] = useState<SiteConfig | null>(null);

  async function loadAdmin() {
    const [nextOverview, nextProbes, nextBaselines] = await Promise.all([
      api<AdminOverview>("/api/admin/overview"),
      api<{ probes: Probe[] }>("/api/admin/probes"),
      api<{ packages: FingerprintPackageInfo[] }>("/api/packages"),
    ]);
    setOverview(nextOverview);
    setConfig(nextOverview.config);
    setProbes(nextProbes.probes);
    setBaselines(nextBaselines.packages);
    setEditing((current) =>
      current
        ? (nextProbes.probes.find((item) => item.id === current.id) ?? null)
        : (nextProbes.probes[0] ?? null),
    );
  }

  async function initialize() {
    setLoading(true);
    setError("");
    try {
      const current = await api<Session>("/api/admin/session");
      setSession(current);
      if (current.isAdmin) await loadAdmin();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void initialize();
  }, []);

  async function action(task: () => Promise<void>) {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await task();
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  async function login(event: FormEvent) {
    event.preventDefault();
    await action(async () => {
      const current = await api<Session>("/api/admin/login", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      setPassword("");
      setSession(current);
      await loadAdmin();
      setNotice("已登录。");
    });
  }

  async function review(decision: "approve" | "reject") {
    if (!report) return;
    await action(async () => {
      const updated = await api<Run>(`/api/admin/runs/${report.id}/review`, {
        method: "POST",
        body: JSON.stringify({ decision, note: reviewNote }),
      });
      setReport(updated);
      await loadAdmin();
      setNotice(decision === "approve" ? t("已公开。") : t("审核结果已保存。"));
    });
  }

  const runs = overview?.runs ?? [];
  const filteredRuns = runs.filter(
    (run) => filter === "all" || run.reviewStatus === filter,
  );

  return (
    <div className="space-y-6">
      <div className="page-heading">
        <h1>{t("管理后台")}</h1>
        {session?.isAdmin && (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={busy || loading}
              onClick={() =>
                void action(async () => {
                  await loadAdmin();
                  setNotice("已刷新。");
                })
              }
            >
              <RefreshCw size={14} />{t("刷新")}</Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                void action(async () => {
                  const next = await api<Session>("/api/admin/logout", {
                    method: "POST",
                    body: "{}",
                  });
                  setSession(next);
                  setOverview(null);
                  setReport(null);
                  setNotice("已退出。");
                })
              }
            >
              <LogOut size={14} />{t("退出登录")}</Button>
          </div>
        )}
      </div>

      {error && (
        <Alert variant="plain" tone="destructive">
          <Alert.Icon />
          <Alert.Description>{t(error)}</Alert.Description>
        </Alert>
      )}
      {notice && (
        <Alert variant="plain" tone="success">
          <Alert.Icon />
          <Alert.Description>{t(notice)}</Alert.Description>
        </Alert>
      )}

      {loading ? (
        <Card className="p-10">
          <div
            className="flex items-center justify-center gap-2.5 text-sm text-muted-foreground"
            role="status"
          >
            <Spinner size="sm" />
            <span>{t("加载中…")}</span>
          </div>
        </Card>
      ) : !session ? (
        <Card>
          <Card.Content className="space-y-4">
            <p className="text-sm text-muted-foreground">{t("暂时无法连接后台，请检查网络后重试。")}</p>
            <Button variant="outline" size="sm" onClick={() => void initialize()}>{t("重新连接")}</Button>
          </Card.Content>
        </Card>
      ) : !session.isAdmin ? (
        <Card className="mx-auto my-8 max-w-md overflow-hidden">
          <Card.Header className="border-b border-border py-4">
            <Card.Title as="h2" className="text-lg">{t("管理员登录")}</Card.Title>
          </Card.Header>
          <Card.Content className="pt-6">
            {session.adminConfigured ? (
              <form
                onSubmit={(event) => void login(event)}
                className="space-y-5"
              >
                <Field name="admin-password">
                  <Field.Label>{t("管理员密码")}</Field.Label>
                  <Input
                    id="admin-password"
                    size="md"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    maxLength={256}
                    placeholder={t("输入管理员密码")}
                  />
                </Field>
                <Button
                  type="submit"
                  size="lg"
                  className="w-full font-semibold"
                  loading={busy}
                >{t("登录后台")}</Button>
              </form>
            ) : (
              <Alert variant="plain" tone="neutral">
                <Alert.Icon />
                <Alert.Description>{t("管理员入口尚未启用。请由站点维护者配置管理员密码后刷新此页面。")}</Alert.Description>
              </Alert>
            )}
          </Card.Content>
          <Card.Footer variant="panel">
            <Link
              to="/probe"
              className="accent-link inline-flex items-center gap-1.5 text-xs"
            >
              <ArrowLeft size={13} />{t("返回模型检测")}</Link>
          </Card.Footer>
        </Card>
      ) : !overview ? (
        <Card>
          <Card.Content className="space-y-4">
            <p className="text-sm text-muted-foreground">{t("后台数据读取失败，登录状态仍然保留。")}</p>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => void action(loadAdmin)}
            >{t("重新加载")}</Button>
          </Card.Content>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {[
              {
                label: t("累计检测"),
                value: overview.totalRuns,
                icon: ClipboardList,
                highlight: false,
              },
              {
                label: t("已完成检测"),
                value: overview.completedRuns,
                icon: CheckCheck,
                highlight: false,
              },
              {
                label: t("待审核报告"),
                value: overview.pendingReviews,
                icon: FileCheck2,
                highlight: overview.pendingReviews > 0,
              },
              {
                label: t("公开基准"),
                value: overview.baselineCount,
                icon: Database,
                highlight: false,
              },
            ].map(({ label, value, icon: Icon, highlight }) => (
              <Kpi
                key={label}
                surface
                className="rounded-2xl shadow-xs"
              >
                <Kpi.Header>
                  <Kpi.Icon
                    tone={highlight ? "good" : "neutral"}
                    className={
                      highlight
                        ? "bg-[#141414] text-[#80b733]"
                        : "bg-muted text-foreground/75"
                    }
                  >
                    <Icon size={15} />
                  </Kpi.Icon>
                  <Kpi.Title>{label}</Kpi.Title>
                </Kpi.Header>
                <Kpi.Content>
                  <Kpi.Value className="text-3xl font-semibold">
                    {value}
                  </Kpi.Value>
                </Kpi.Content>
              </Kpi>
            ))}
          </div>

          <Tabs
            value={tab}
            onValueChange={(value) => setTab(value)}
            variant="underline"
          >
            <Tabs.List aria-label={t("后台管理")}>
              <Tabs.Trigger value="reviews">
                <ShieldCheck size={16} />{t("报告审核")}<Tabs.Badge>{overview.pendingReviews}</Tabs.Badge>
              </Tabs.Trigger>
              <Tabs.Trigger value="probes">
                <BookOpen size={16} />{t("指纹题库")}</Tabs.Trigger>
              <Tabs.Trigger value="baselines">
                <Database size={16} />{t("公开基准")}</Tabs.Trigger>
              <Tabs.Trigger value="settings">
                <Settings2 size={16} />{t("站点设置")}</Tabs.Trigger>
            </Tabs.List>

            <Tabs.Content value="reviews" className="pt-2">
              <Card as="section" className="overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border px-6 py-4">
                  <h2 className="text-base font-semibold text-foreground">{t("报告审核")}</h2>
                  <div className="flex items-center gap-2.5">
                    <span className="text-xs text-muted-foreground">{t("状态")}</span>
                    <Select
                      items={filterItems.map(item=>({...item,label:t(item.label)}))}
                      value={filter}
                      onValueChange={(value) => {
                        if (value) setFilter(value);
                      }}
                    >
                      <Select.Trigger
                        size="sm"
                        className="w-36"
                        aria-label={t("筛选审核状态")}
                      >
                        <Select.Value />
                      </Select.Trigger>
                      <Select.Content alignItemWithTrigger={false}>
                        {filterItems.map((item) => (
                          <Select.Item key={item.value} value={item.value}>
                            {t(item.label)}
                          </Select.Item>
                        ))}
                      </Select.Content>
                    </Select>
                  </div>
                </div>
                {filteredRuns.length ? (
                  <Table framed>
                    <Table.Header>
                      <Table.Row>
                        <Table.Head>{t("中转站 / 模型")}</Table.Head>
                        <Table.Head>{t("完成时间")}</Table.Head>
                        <Table.Head align="end">{t("所选模型匹配度")}</Table.Head>
                        <Table.Head>{t("状态")}</Table.Head>
                        <Table.Head align="end">{t("操作")}</Table.Head>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {filteredRuns.map((run) => (
                        <Table.Row key={run.id}>
                          <Table.Cell className="py-3.5">
                            <span className="block font-medium text-foreground">
                              {run.providerName}
                            </span>
                            <span className="mt-0.5 block font-mono text-xs text-muted-foreground break-all">
                              {run.model}
                            </span>
                          </Table.Cell>
                          <Table.Cell className="whitespace-nowrap text-xs text-muted-foreground tabular-nums">
                            {date(run.completedAt ?? run.createdAt)}
                          </Table.Cell>
                          <Table.Cell align="end">
                            <span className="font-semibold text-foreground">
                              {score(run.consistencyScore)}
                            </span>
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              {run.completed} / {run.total}{t("项")}</span>
                          </Table.Cell>
                          <Table.Cell>
                            <Badge
                              size="sm"
                              dot
                              variant={
                                run.reviewStatus === "approved"
                                  ? "success"
                                  : run.reviewStatus === "pending"
                                    ? "warning"
                                    : "secondary"
                              }
                            >
                              {t(reviewNames[run.reviewStatus])}
                            </Badge>
                          </Table.Cell>
                          <Table.Cell align="end">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setReport(run);
                                setReviewNote(run.reviewNote);
                              }}
                            >
                              <Eye size={14} />{t("查看")}</Button>
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                ) : (
                  <div className="px-6 py-16 text-center text-sm text-muted-foreground">
                    {filter === "pending"
                      ? t("没有待审核报告")
                      : t("没有符合条件的记录")}
                  </div>
                )}
              </Card>
            </Tabs.Content>

            <Tabs.Content value="probes" className="space-y-4 pt-2">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-base font-semibold text-foreground">{t("指纹题库")}</h2>
                <p className="text-xs text-muted-foreground">{t("公开题库只读，不修改题面或采样参数。")}</p>
              </div>
              <div className="grid gap-5 lg:grid-cols-[268px_minmax(0,1fr)]">
                <Card className="h-fit overflow-hidden">
                  <div className="border-b border-border bg-muted/40 px-4 py-3 text-xs font-medium text-muted-foreground">
                    {probes.length}{t("个公开采样提示词")}</div>
                  <div className="space-y-1 p-2">
                    {probes.map((probe) => {
                      const active = editing?.id === probe.id;
                      return (
                        <button
                          key={probe.id}
                          type="button"
                          onClick={() => setEditing(probe)}
                          aria-pressed={active}
                          className={`w-full rounded-xl px-3 py-2.5 text-left transition-colors ${
                            active
                              ? "bg-[#141414] text-white"
                              : "text-foreground hover:bg-muted"
                          }`}
                        >
                          <span className="block text-sm font-medium">
                            {probe.name}
                          </span>
                          <span
                            className={`mt-0.5 block text-xs ${
                              active ? "text-[#80b733]" : "text-muted-foreground"
                            }`}
                          >
                            {t(categoryNames[probe.category] ?? "统计指纹采样")}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </Card>

                {editing ? (
                  <Card as="section">
                    <Card.Header className="border-b border-border py-4">
                      <Card.Title as="h3" className="text-base">{t("题目详情")}</Card.Title>
                      <Card.Description>{editing.description}</Card.Description>
                    </Card.Header>
                    <Card.Content className="space-y-5 pt-5">
                      {editing.system && (
                        <div className="space-y-2">
                          <h4 className="text-xs font-medium text-muted-foreground">{t("系统提示")}</h4>
                          <pre className="rounded-xl border border-border bg-muted/50 p-4 text-xs leading-relaxed text-foreground">
                            {editing.system}
                          </pre>
                        </div>
                      )}
                      <div className="space-y-2">
                        <h4 className="text-xs font-medium text-muted-foreground">{t("采样问题")}</h4>
                        <pre className="rounded-xl border border-border bg-muted/50 p-4 text-xs leading-relaxed text-foreground">
                          {editing.prompt}
                        </pre>
                      </div>
                      {editing.parameters && (
                        <div className="space-y-2">
                          <h4 className="text-xs font-medium text-muted-foreground">{t("上游采样参数")}</h4>
                          <pre className="rounded-xl border border-border bg-muted/50 p-4 text-xs leading-relaxed text-foreground">
                            {JSON.stringify(editing.parameters, null, 2)}
                          </pre>
                        </div>
                      )}
                      {editing.history?.length ? (
                        <details className="group text-sm">
                          <summary className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                            <span>{t("公开题目的前置对话")}</span>
                            <ChevronDown
                              size={14}
                              className="text-muted-foreground transition-transform duration-200 group-open:rotate-180"
                            />
                          </summary>
                          <pre className="mt-3 rounded-xl border border-border bg-muted/50 p-4 text-xs leading-relaxed text-foreground">
                            {JSON.stringify(editing.history, null, 2)}
                          </pre>
                        </details>
                      ) : null}
                    </Card.Content>
                    <Card.Footer variant="panel" className="flex-wrap justify-between gap-2 text-xs">
                      <a
                        href={
                          editing.sourceUrl ??
                          "https://github.com/Ikaleio/lm-detector"
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="accent-link inline-flex items-center gap-1"
                      >{t("查看公开来源")}<ArrowUpRight size={13} />
                      </a>
                      <span className="text-muted-foreground">
                        MIT
                      </span>
                    </Card.Footer>
                  </Card>
                ) : (
                  <Card>
                    <Card.Content className="text-sm text-muted-foreground">{t("指纹题库尚未加载，请检查检测服务。")}</Card.Content>
                  </Card>
                )}
              </div>
            </Tabs.Content>

            <Tabs.Content value="baselines" className="pt-2">
              <Card as="section">
                <Card.Header className="border-b border-border py-4">
                  <Card.Title as="h2" className="text-base">{t("公开基准")}</Card.Title>
                </Card.Header>
                <Card.Content className="space-y-5 pt-5">
                  {baselines.length ? (
                    <div className="grid gap-4 md:grid-cols-2">
                      {baselines.map((pack) => (
                        <Card
                          as="article"
                          variant="inset"
                          size="sm"
                          key={pack.id}
                        >
                          <Card.Header>
                            <Card.Title as="h3">{pack.name}</Card.Title>
                            <Card.Action>
                              <Badge variant="outline" size="sm">{t("自动协议")}</Badge>
                            </Card.Action>
                          </Card.Header>
                          <Card.Content className="space-y-3">
                            <p className="font-mono text-xs text-muted-foreground break-all">
                              {pack.version}
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              <Badge variant="secondary" size="sm">
                                {pack.models.length}{t("个参考模型")}</Badge>
                              <Badge variant="secondary" size="sm">
                                {pack.mode}
                              </Badge>
                            </div>
                            <p className="text-xs font-medium text-foreground tabular-nums">{t("数字指纹 · 每组")}{pack.tiers.high}{t("题")}</p>
                            <p className="text-xs leading-relaxed text-muted-foreground">
                              {pack.validationNote}
                            </p>
                            <details className="group border-t border-border pt-3 text-xs">
                              <summary className="flex items-center justify-between font-medium text-foreground">
                                <span>{t("查看模型与数据来源")}</span>
                                <ChevronDown
                                  size={14}
                                  className="text-muted-foreground transition-transform duration-200 group-open:rotate-180"
                                />
                              </summary>
                              <ul className="mt-3 space-y-1.5 text-muted-foreground">
                                {pack.models.map((model) => (
                                  <li
                                    key={model.id}
                                    className="flex flex-wrap justify-between gap-2"
                                  >
                                    <span className="font-medium text-foreground">
                                      {model.name}
                                    </span>
                                    <span className="font-mono">
                                      {model.referenceOnly
                                        ? t("仅参考")
                                        : model.requestModel}
                                    </span>
                                  </li>
                                ))}
                              </ul>
                              <p className="mt-3 font-mono break-all text-muted-foreground">{t("数据摘要")}{pack.contentHash}
                              </p>
                              <p className="mt-1.5 text-muted-foreground">
                                {pack.license}
                              </p>
                              <a
                                href={pack.sourceUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="accent-link mt-2.5 inline-flex items-center gap-1"
                              >{t("上游数据包")}<ArrowUpRight size={13} />
                              </a>
                            </details>
                          </Card.Content>
                        </Card>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-xl border border-dashed border-border px-5 py-10 text-center text-sm text-muted-foreground">{t("尚未加载公开基准")}</div>
                  )}
                  <Alert variant="plain" tone="neutral">
                    <Alert.Icon />
                    <Alert.Description>{t("来源：Ikaleio/lm-detector · MIT")}</Alert.Description>
                  </Alert>
                </Card.Content>
              </Card>
            </Tabs.Content>

            <Tabs.Content value="settings" className="space-y-5 pt-2">
              {config && (
                <Card className="max-w-2xl overflow-hidden">
                  <form
                    onSubmit={(event) => {
                      event.preventDefault();
                      void action(async () => {
                        const saved = await api<SiteConfig>(
                          "/api/admin/config",
                          {
                            method: "PUT",
                            body: JSON.stringify({
                              siteName: config.siteName,
                              announcement: config.announcement,
                            }),
                          },
                        );
                        setConfig(saved);
                        setOverview({ ...overview, config: saved });
                        setNotice("设置已保存。");
                      });
                    }}
                  >
                    <Card.Header className="border-b border-border pb-4">
                      <Card.Title as="h2" className="text-base">{t("站点设置")}</Card.Title>
                    </Card.Header>
                    <Card.Content className="space-y-5 pt-6">
                      <Field name="site-name">
                        <Field.Label>{t("站点名称")}</Field.Label>
                        <Input
                          id="site-name"
                          size="md"
                          required
                          maxLength={60}
                          value={config.siteName}
                          onChange={(event) =>
                            setConfig({
                              ...config,
                              siteName: event.target.value,
                            })
                          }
                        />
                      </Field>
                      <Field name="site-announcement">
                        <Field.Label>{t("站点公告")}</Field.Label>
                        <Textarea
                          id="site-announcement"
                          minRows={4}
                          maxLength={500}
                          value={config.announcement}
                          onChange={(event) =>
                            setConfig({
                              ...config,
                              announcement: event.target.value,
                            })
                          }
                          placeholder={t("公告内容")}
                        />
                        <Field.Description>{t("留空则不显示公告。")}</Field.Description>
                      </Field>
                      <Field name="minimum-samples">
                        <Field.Label>{t("正式上榜的最少样本数")}</Field.Label>
                        <Input
                          id="minimum-samples"
                          size="md"
                          className="max-w-52"
                          readOnly
                          value={t("{0} 份经审核报告", {0:config.minRankingSamples})}
                        />
                      </Field>
                    </Card.Content>
                    <Card.Footer variant="panel">
                      <Button
                        type="submit"
                        className="font-semibold"
                        loading={busy}
                      >
                        <Save size={15} />{t("保存站点设置")}</Button>
                    </Card.Footer>
                  </form>
                </Card>
              )}
              <AdminPasswordForm busy={busy} onSubmit={async values=>{
                setBusy(true);setError('');setNotice('');
                try {
                  const next=await api<Session>('/api/admin/password',{method:'POST',body:JSON.stringify(values)});
                  setSession(next);setPassword('');setOverview(null);setReport(null);
                  setNotice('密码已修改，请使用新密码登录。');
                }finally{setBusy(false);}
              }} />
            </Tabs.Content>
          </Tabs>
        </>
      )}

      <Dialog
        open={Boolean(report)}
        onOpenChange={(open) => {
          if (!open && !busy) setReport(null);
        }}
      >
        <Dialog.Content size="lg" className="max-w-3xl">
          <Dialog.Header
            title={t("审核报告")}
            description={
              report ? `${report.providerName} / ${report.model}` : ""
            }
          />
          <Dialog.Body>
            {error && (
              <Alert variant="plain" tone="destructive">
                <Alert.Icon />
                <Alert.Description>{t(error)}</Alert.Description>
              </Alert>
            )}
            {report && (
              <>
                <div className="flex flex-wrap gap-2">
                  <Badge
                    size="sm"
                    dot
                    variant={
                      report.reviewStatus === "approved"
                        ? "success"
                        : "secondary"
                    }
                  >
                    {t(reviewNames[report.reviewStatus])}
                  </Badge>
                  <Badge variant="outline" size="sm">
                    {report.mode ? t(detectionNames[report.mode]) : report.tier === "high"
                      ? t("深入采样")
                      : report.tier === "medium"
                        ? t("标准采样")
                        : t("快速采样")}
                  </Badge>
                  <Badge variant="outline" size="sm">{t("所选模型匹配度")}{score(report.consistencyScore)}
                  </Badge>
                </div>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {report.evidence}
                </p>
                {report.fingerprint && (
                  <Alert
                    variant="plain"
                    tone={
                      report.fingerprint.verdict === "match"
                        ? "success"
                        : report.fingerprint.verdict === "mismatch"
                          ? "warning"
                          : "neutral"
                    }
                  >
                    <Alert.Icon />
                    <Alert.Title>
                      {report.fingerprint.verdict === "match"
                        ? t("与所选模型指纹一致")
                        : report.fingerprint.verdict === "mismatch"
                          ? t("与所选模型指纹存在偏离")
                          : t("证据不足")}
                    </Alert.Title>
                    <Alert.Description>{t("有效样本")}{report.fingerprint.valid_samples}{t("/ 计划")}{" "}
                      {report.fingerprint.planned_samples}。
                      {report.fingerprint.reasons.length > 0 && (
                        <span className="mt-1.5 block font-mono text-xs">
                          {report.fingerprint.reasons.join(" · ")}
                        </span>
                      )}
                    </Alert.Description>
                  </Alert>
                )}
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-xl border border-border bg-muted/30 p-4 text-xs">
                  <dt className="text-muted-foreground">{t("端点")}</dt>
                  <dd className="font-mono break-all text-foreground">
                    {report.baseUrl}
                  </dd>
                  <dt className="text-muted-foreground">{t("基准版本")}</dt>
                  <dd className="font-mono break-all text-foreground">
                    {report.suiteVersion}
                  </dd>
                  <dt className="text-muted-foreground">{t("检测进度")}</dt>
                  <dd className="tabular-nums text-foreground">
                    {report.completed} / {report.total}
                  </dd>
                  <dt className="text-muted-foreground">{t("公开基准")}</dt>
                  <dd className="text-foreground">
                    {report.baselineName ?? t("未使用公开基准")}
                  </dd>
                </dl>
                <div className="space-y-2">
                  {report.results.map((result, index) => (
                    <details
                      key={`${result.probeId}-${index}`}
                      className="group rounded-xl border border-border bg-card p-3"
                    >
                      <summary className="flex items-center gap-2.5 text-xs font-medium">
                        <span
                          className={
                            result.status === "error"
                              ? "text-destructive"
                              : result.status === "unknown"
                                ? "text-warning"
                                : "text-brand-ink"
                          }
                        >
                          {result.status === "error"
                            ? t("请求失败")
                            : result.status === "unknown"
                              ? t("状态未知")
                              : t("已采集")}
                        </span>
                        <span className="flex-1 truncate text-foreground">
                          {result.name}
                        </span>
                        <ChevronDown
                          size={14}
                          className="shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-180"
                        />
                      </summary>
                      <div className="mt-3 space-y-2.5 border-t border-border/70 pt-3 text-xs">
                        <p className="text-muted-foreground tabular-nums">
                          {result.latencyMs}{t("ms · 返回模型：")}{result.reportedModel ?? t("未提供")}
                        </p>
                        <div>
                          <p className="mb-1 font-medium text-foreground">{t("模型响应")}</p>
                          <pre className="rounded-lg border border-border bg-muted/50 p-3 text-xs leading-relaxed text-foreground">
                            {result.response || result.error || t("无文本响应")}
                          </pre>
                        </div>
                      </div>
                    </details>
                  ))}
                </div>
                {report.reviewStatus !== "private" && (
                  <Field name="review-note">
                    <Field.Label>{t("审核说明")}</Field.Label>
                    <Textarea
                      id="review-note"
                      minRows={3}
                      maxLength={1000}
                      value={reviewNote}
                      onChange={(event) => setReviewNote(event.target.value)}
                      placeholder={t("记录核查依据，或说明暂不公开的原因")}
                    />
                  </Field>
                )}
                {report.reviewStatus === "private" && (
                  <p className="text-sm text-muted-foreground">
                    {report.reviewNote || t("数据不足，未计入榜单。")}
                  </p>
                )}
              </>
            )}
          </Dialog.Body>
          <Dialog.Footer>
            {report?.reviewStatus === "pending" ? (
              <>
                <Button
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void review("reject")}
                >
                  <X size={15} />{t("不予公开")}</Button>
                <Button
                  className="font-semibold"
                  loading={busy}
                  onClick={() => void review("approve")}
                >
                  <Check size={15} />{t("审核通过")}</Button>
              </>
            ) : report?.reviewStatus === "approved" ? (
              <Button
                variant="destructive"
                loading={busy}
                onClick={() => void review("reject")}
              >{t("撤回公开")}</Button>
            ) : (
              <Dialog.Close render={<Button variant="secondary" />}>{t("关闭详情")}</Dialog.Close>
            )}
          </Dialog.Footer>
        </Dialog.Content>
      </Dialog>
    </div>
  );
}
