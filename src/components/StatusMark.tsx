// SPDX-License-Identifier: AGPL-3.0-only
// Native SVG status indicator. No React Bits/Commons Clause implementation.
import type { CSSProperties, ReactNode } from 'react';
import { t } from '../lib/i18n';
import './StatusMark.css';
export type StatusMarkStatus = 'pending' | 'running' | 'done' | 'failed' | 'cancelled' | 'skipped';
interface Props {
  status?: StatusMarkStatus; progress?: number; label?: ReactNode;
  size?: number; fontSize?: number; color?: string; doneColor?: string; errorColor?: string; strike?: boolean;
}
const labels = {pending:'等待测试',running:'采样中',done:'测试完成',failed:'采样失败',cancelled:'已停止',skipped:'无需测试'};
export default function StatusMark({status='pending',progress,label,size=19,fontSize=13,color='currentColor',doneColor='var(--brand-accent-ink)',errorColor='var(--destructive)'}:Props) {
  const value=typeof progress==='number'&&Number.isFinite(progress)?Math.min(1,Math.max(0,progress)):undefined;
  const ink=status==='done'?doneColor:status==='failed'?errorColor:color;
  const inactive=['pending','skipped','cancelled'].includes(status);
  const spoken=t(labels[status])+(status==='running'&&value!==undefined?' '+Math.floor(value*100)+'%':'');
  return <span className="status-mark" data-status={status} style={{fontSize,'--status-ink':ink} as CSSProperties}>
    <svg className="status-mark-glyph" viewBox="0 0 20 20" width={size} height={size} aria-hidden="true">
      <circle cx="10" cy="10" r="8" pathLength="100" className="status-track" strokeDasharray={inactive?'2 7':undefined}/>
      {status==='running' && <circle cx="10" cy="10" r="8" pathLength="100" className={'status-progress'+(value===undefined?' status-spinning':'')}
        strokeDasharray={`${value===undefined?25:value*100} 100`} transform="rotate(-90 10 10)"/>}
      {status==='done' && <path className="status-result" d="m6 10 3 3 5-6"/>}
      {status==='failed' && <path className="status-result" d="m7 7 6 6m0-6-6 6"/>}
      {status==='cancelled' && <path d="M6 10h8"/>}
    </svg>
    <span className="sr-only">{spoken}: </span><span className="status-mark__label">{label}</span>
  </span>;
}
