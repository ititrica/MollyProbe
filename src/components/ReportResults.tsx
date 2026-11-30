import { Check, CircleHelp, Minus, X } from 'lucide-react';
import { Badge } from 'panelui-web/badge';
import type { Run } from '../../shared/types';
import { summarizeTests, testResultNames } from '../../shared/report-summary';
import { t } from '../lib/i18n';

export default function ReportResults({run}: {run: Run}) {
  const results = summarizeTests(run);
  return <section className="report-results" aria-label={t('采样记录')}>
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-sm font-semibold text-foreground">{t('采样记录')}</h3>
      <span className="text-xs tabular-nums text-muted-foreground">{t('{0} 个检测项目', {0:results.length})}</span>
    </div>
    <ul className="report-result-list">
      {results.map(result => {
        const bad = result.status === 'failed' || result.status === 'error';
        const good = result.status === 'passed' || result.status === 'observed';
        const Icon = good ? Check : bad ? X : result.status === 'skipped' ? Minus : CircleHelp;
        return <li key={result.id} className="report-result-row" data-result={result.status}>
          <span className="report-result-icon"><Icon size={14}/></span>
          <div className="min-w-0">
            <p className="text-[13px] font-medium text-foreground">{/^数组样本 \d+$/.test(result.name) ? t('数组样本 {0}', {0:result.name.split(' ').at(-1)!}) : t(result.name)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {result.status === 'skipped' ? t('无需测试') : t('完成 {0}/{1} 次采样', {0:result.completed, 1:result.total})}
              {result.stage === 'intelligence' && <> · {t('{0} 项通过', {0:result.passed})}</>}
              {result.errors > 0 && <> · {t('{0} 项采样失败', {0:result.errors})}</>}
            </p>
          </div>
          <Badge variant={bad ? 'destructive' : good ? 'success' : 'secondary'}>{t(testResultNames[result.status])}</Badge>
        </li>;
      })}
    </ul>
  </section>;
}
