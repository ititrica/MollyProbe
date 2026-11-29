import { t } from "../lib/i18n";
import { useEffect, useMemo, useState } from "react";
import { Plus, RefreshCw, Search } from "lucide-react";
import { Alert } from "panelui-web/alert";
import { Badge } from "panelui-web/badge";
import { Button } from "panelui-web/button";
import { Card } from "panelui-web/card";
import { Input } from "panelui-web/input";
import { Select } from "panelui-web/select";
import { Spinner } from "panelui-web/spinner";
import { Table } from "panelui-web/table";
import type { LeaderboardEntry } from "../../shared/types";
import { api } from "../lib/api";
import { Link } from "react-router-dom";

const sortItems = [
  { value: "match", label: "信任度" },
  { value: "fingerprint", label: "指纹通过率" },
  { value: "intelligence", label: "智力通过率" },
];

export default function Leaderboard() {
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("match");
  const [loading, setLoading] = useState(true);

  function load() {
    setError("");
    setLoading(true);
    api<{ entries: LeaderboardEntry[] }>("/api/leaderboard")
      .then((result) => {
        setEntries(result.entries);
      })
      .catch((failure: Error) => setError(failure.message))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);
  const rows = useMemo(() => entries
    .filter(entry => entry.siteUrl.toLowerCase().includes(query.toLowerCase()))
    .sort((a,b) => (sort === "fingerprint"
      ? (b.fingerprintPassRate ?? -1) - (a.fingerprintPassRate ?? -1)
      : sort === "intelligence" ? (b.intelligencePassRate ?? -1) - (a.intelligencePassRate ?? -1) : b.matchRate - a.matchRate) || b.samples - a.samples), [entries, query, sort]);

  return (
    <>
      <div className="page-heading">
        <h1>{t("排行榜")}</h1>
        <Button size="sm" className="font-semibold" render={<Link to="/probe" />}>
          <Plus size={15} />{t("提交检测")}</Button>
      </div>

      <Card as="section" className="records-card overflow-hidden">
        <div className="records-toolbar rank-toolbar items-center border-b border-border py-4">
          <Input.Group size="md" className="rank-search">
            <Input.Addon>
              <Search size={14} />
            </Input.Addon>
            <Input
              aria-label={t("搜索中转站")}
              placeholder={t("搜索站点")}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </Input.Group>

          <Select
            items={sortItems.map(item=>({...item,label:t(item.label)}))}
            value={sort}
            onValueChange={(value) => {
              if (value) setSort(value);
            }}
          >
            <Select.Trigger
              size="md"
              className="rank-sort"
              aria-label={t("榜单排序")}
            >
              <Select.Value />
            </Select.Trigger>
            <Select.Content alignItemWithTrigger={false}>
              {sortItems.map((item) => (
                <Select.Item key={item.value} value={item.value}>
                  {t(item.label)}
                </Select.Item>
              ))}
            </Select.Content>
          </Select>
          <Button variant="outline" size="sm" onClick={load} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} />{t("刷新")}</Button>
        </div>

        {error && (
          <div className="p-6">
            <Alert variant="plain" tone="destructive">
              <Alert.Icon />
              <Alert.Description>{t(error)}</Alert.Description>
              <Alert.Actions>
                <Button variant="outline" size="sm" onClick={load}>{t("重试")}</Button>
              </Alert.Actions>
            </Alert>
          </div>
        )}

        {loading ? (
          <div
            className="flex items-center justify-center gap-2.5 py-20 text-sm text-muted-foreground"
            role="status"
          >
            <Spinner size="sm" />
            <span>{t("加载中…")}</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-muted-foreground">
            {entries.length ? t("没有匹配站点") : t("暂无已审核数据")}
          </div>
        ) : (
          <Table framed className="rank-table">
            <Table.Header>
              <Table.Row>
                <Table.Head className="w-[18%]">{t("信任度")}</Table.Head>
                <Table.Head className="w-[21%]">{t("指纹通过率")}</Table.Head>
                <Table.Head className="w-[21%]">{t("智力通过率")}</Table.Head>
                <Table.Head>{t("站点")}</Table.Head>
              </Table.Row>
            </Table.Header>
            <Table.Body>
              {rows.map((entry) => {
                const trust = entry.matchRate === undefined ? null : entry.matchRate >= 90 ? "high" : entry.matchRate >= 65 ? "medium" : "low";
                const tone = trust === "high" ? "success" : trust === "medium" ? "warning" : trust === "low" ? "destructive" : "secondary";
                const siteUrl = /^https?:\/\//i.test(entry.siteUrl ?? "") ? entry.siteUrl : undefined;
                return (
                  <Table.Row key={entry.id}>
                    <Table.Cell className="py-4">
                      <Badge
                        variant={tone}
                        className="rank-trust"
                        data-trust={trust ?? "unknown"}
                        title={entry.matchRate === undefined ? t("暂无数据") : t("相符率 {0}% · {1} 次有效结果", {0:entry.matchRate.toFixed(1),1:entry.samples})}
                      >
                        {trust === "high" ? t("高") : trust === "medium" ? t("中") : trust === "low" ? t("低") : "—"}
                      </Badge>
                    </Table.Cell>
                    <Table.Cell className="font-medium tabular-nums text-foreground" title={t("同站点、同模型、同结果 6 小时内计一次；指纹相符计为通过，疑似计入分母，数据不足除外")}>
                      {entry.fingerprintPassRate == null ? "—" : `${Number(entry.fingerprintPassRate.toFixed(1))}%`}
                    </Table.Cell>
                    <Table.Cell className="font-medium tabular-nums text-foreground" title={t("同站点、同模型、同结果 6 小时内计一次；智力通过计为通过，数据不足除外")}>
                      {entry.intelligencePassRate == null ? "—" : `${Number(entry.intelligencePassRate.toFixed(1))}%`}
                    </Table.Cell>
                    <Table.Cell className="py-4 whitespace-normal break-all">
                      {siteUrl ? (
                        <a href={siteUrl} target="_blank" rel="noopener noreferrer" className="rank-site">
                          <span className="font-medium">{siteUrl.replace(/^https?:\/\//i, "")}</span>
                        </a>
                      ) : <span className="font-medium text-foreground">{entry.siteUrl}</span>}
                    </Table.Cell>
                  </Table.Row>
                );
              })}
            </Table.Body>
          </Table>
        )}

        <Card.Footer variant="panel" className="flex-wrap justify-between gap-2 text-xs text-muted-foreground">
          <span>{t("本站不接受付费上榜，排行仅依赖原始测试数据")}</span>
        </Card.Footer>
      </Card>
    </>
  );
}
