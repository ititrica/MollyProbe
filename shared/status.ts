export const statusCategories = ['api', 'chat', 'work'] as const;
export type StatusCategory = typeof statusCategories[number];
export type ServiceState = 'operational' | 'degraded' | 'outage' | 'maintenance' | 'unknown';
export const statusHistoryMinutes = 60;
export const statusInterval = 360_000;
export const statusHistoryBuckets = statusHistoryMinutes * 60_000 / statusInterval;
export const statusStaleAfter = statusInterval * 3;
/** Align the same bounded history window in storage and in the visible chart. */
export function statusHistoryWindow(history:ServiceState[]|undefined, endAt:string|undefined, now:number):ServiceState[] {
  const end=Math.floor(now/statusInterval)*statusInterval;
  const previous=endAt?Date.parse(endAt):NaN;
  if(!Number.isFinite(previous)||previous>end)return Array(statusHistoryBuckets).fill('unknown');
  const steps=Math.min(statusHistoryBuckets,Math.max(0,Math.round((end-previous)/statusInterval)));
  const tail=history?.slice(-statusHistoryBuckets)??[];
  const padded=[...Array(statusHistoryBuckets-tail.length).fill('unknown'),...tail];
  return [...padded.slice(steps),...Array(steps).fill('unknown')];
}
export const serviceStateNames: Record<ServiceState,string> = {
  operational:'正常', degraded:'性能下降', outage:'不可用', maintenance:'维护中', unknown:'暂无数据',
};
export interface ServiceStatus {
  label: string;
  state: ServiceState;
  sourceUrl?: string;
  checkedAt: string | null;
  stale: boolean;
  error?: 'fetch' | 'mapping';
  components: {name: string; state: ServiceState}[];
  history?: ServiceState[];
}
export interface ProviderStatus {
  id: string; name: string; region: 'china' | 'global'; website: string;
  services: Partial<Record<StatusCategory, ServiceStatus>>;
}
export interface StatusSnapshot {
  providers: ProviderStatus[];
  checkedAt: string | null;
  attemptedAt: string | null;
  refreshing: boolean;
  refreshInterval: number;
  historyEndAt?: string;
}
