import { t } from "../lib/i18n";
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Alert } from 'panelui-web/alert';
import { Badge } from 'panelui-web/badge';
import { Button } from 'panelui-web/button';
import { Card } from 'panelui-web/card';
import { Input } from 'panelui-web/input';
import { Table } from 'panelui-web/table';
import { Search } from 'lucide-react';
import type { Run } from '../../shared/types';
import { detectionNames, jobStates, historyResults, type HistoryEntry } from '../../shared/jobs';
import { api, ApiError, date } from '../lib/api';
import Report from '../components/Report';

function ResultBadge({record}: {record: HistoryEntry}) {
  const pending = record.state === 'queued' || record.state === 'running';
  const tones = {match: 'success', mismatch: 'destructive', suspected: 'warning', insufficient: 'secondary'} as const;
  return <Badge className="history-result" variant={pending ? 'secondary' : tones[record.result]}
    data-result={pending ? record.state : record.result}>
    {t(pending ? jobStates[record.state] : historyResults[record.result])}
  </Badge>;
}

export default function History() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [records, setRecords] = useState<HistoryEntry[]>([]);
  const [run, setRun] = useState<Run>();
  const [publicRecord, setPublicRecord] = useState<HistoryEntry>();
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    setLoading(true);
    setRun(undefined);
    setPublicRecord(undefined);
    setError('');
    async function refresh() {
      let again = true;
      try {
        const options = {signal:controller.signal};
        if (id) {
          try {
            const report = await api<Run>('/api/runs/' + id, options);
            if (controller.signal.aborted) return;
            setRun(report);
            again = report.queueState === 'queued' || report.queueState === 'running';
          } catch (failure) {
            if (!(failure instanceof ApiError) || failure.status !== 404) throw failure;
            const data = await api<{records:HistoryEntry[]}>('/api/history', options);
            if (controller.signal.aborted) return;
            const record = data.records.find(record => record.id === id);
            if (!record) throw failure;
            setPublicRecord(record);
            again = record.state === 'queued' || record.state === 'running';
          }
        } else {
          const data = await api<{records:HistoryEntry[]}>('/api/history',options);
          if (controller.signal.aborted) return;
          setRecords(data.records);
        }
        setError('');
      } catch (e) {
        if (!controller.signal.aborted) setError((e as Error).message);
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
          if (again) timer = setTimeout(refresh, id ? 1500 : 4000);
        }
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id]);
  const filtered = records.filter(r => (r.address + ' ' + r.model + ' ' + t(historyResults[r.result]) + ' ' + t(jobStates[r.state])).toLowerCase().includes(search.trim().toLowerCase()));
  return <>
    <div className="page-heading">
      <h1>{id ? t("检测报告") : t("检测记录")}</h1>
      <Button size="sm" variant="outline" render={<Link to={id ? '/history' : '/probe'} />}>{id ? t("全部记录") : t("新建检测")}</Button>
    </div>
    {error && <Alert className="mb-4" tone="destructive"><Alert.Icon/><Alert.Description>{t(error)}</Alert.Description></Alert>}
    {id ? (run?.id === id ? <>
      {run.mode && <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground" role="status">
        <span>{t(detectionNames[run.mode])}</span>
        <Badge variant={run.queueState === 'failed' ? 'destructive' : 'secondary'}>{t(jobStates[run.queueState!])}</Badge>
        <span>{run.completed} / {run.total}{t("项")}</span>
      </div>}
      {run.queueError && <Alert className="mt-4" tone="destructive"><Alert.Icon/><Alert.Description>{run.queueError}</Alert.Description></Alert>}
      {(run.completed > 0 || !run.mode) && <Report run={run} onUpdate={setRun}/>}
    </> : publicRecord?.id === id ? (
      <Card as="section" className="public-record">
        <Card.Header>
          <Card.Title>{t("检测结果")}</Card.Title>
          <Card.Action><ResultBadge record={publicRecord}/></Card.Action>
        </Card.Header>
        <Card.Content>
          <dl className="public-record-fields">
            <dt>{t("中转站地址")}</dt><dd>{publicRecord.address}</dd>
            <dt>{t("模型")}</dt><dd>{publicRecord.model}</dd>
            <dt>{t("时间")}</dt><dd><time dateTime={publicRecord.time}>{date(publicRecord.time)}</time></dd>
          </dl>
        </Card.Content>
      </Card>
    ) : loading && <p role="status">{t("加载中…")}</p>) : (
      <Card as="section" className="records-card overflow-hidden">
        <div className="records-toolbar flex flex-wrap items-center justify-between py-4">
          <Input.Group className="w-full sm:max-w-[300px]">
            <Input.Addon><Search size={15}/></Input.Addon>
            <Input aria-label={t("筛选记录")} placeholder={t("筛选地址、模型或结果")} value={search} onChange={e => setSearch(e.target.value)}/>
          </Input.Group>
          <span className="text-xs tabular-nums text-muted-foreground">{records.length}{t("/ 500 条")}</span>
        </div>
        <div className="overflow-x-auto">
          <Table framed className="min-w-[600px]">
            <Table.Header><Table.Row>
              <Table.Head>{t("中转站地址")}</Table.Head><Table.Head>{t("模型")}</Table.Head><Table.Head>{t("识别结果")}</Table.Head><Table.Head>{t("时间")}</Table.Head>
            </Table.Row></Table.Header>
            <Table.Body>
              {filtered.map(r => <Table.Row key={r.id} className="history-row" tabIndex={0}
                aria-label={t("查看 {0} 检测报告", {0:r.model})}
                onClick={() => { if (!window.getSelection()?.toString()) navigate('/reports/' + r.id); }}
                onKeyDown={event => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    navigate('/reports/' + r.id);
                  }
                }}>
                <Table.Cell className="max-w-80 break-all">{r.address}</Table.Cell>
                <Table.Cell className="max-w-64 break-all">{r.model}</Table.Cell>
                <Table.Cell><ResultBadge record={r}/></Table.Cell>
                <Table.Cell className="whitespace-nowrap tabular-nums"><time dateTime={r.time}>{date(r.time)}</time></Table.Cell>
              </Table.Row>)}
              {!filtered.length && <Table.Row><Table.Cell colSpan={4} className="py-12 text-center text-muted-foreground">{loading ? t("加载中…") : search ? t("没有匹配的记录") : t("暂无检测记录")}</Table.Cell></Table.Row>}
            </Table.Body>
          </Table>
        </div>
      </Card>
    )}
  </>;
}
