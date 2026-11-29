import { t } from "../lib/i18n";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { DetectionButton } from "../components/DetectionButton";
import type { RunProgress } from "../../shared/types";
import FingerprintSignal from "../components/FingerprintSignal";
import {
  Plus,
  Trash2,
  Check,
  ChevronDown,
  Eye,
  EyeOff,
  X,
  RefreshCw,
} from "lucide-react";
import { Alert } from "panelui-web/alert";
import { Button } from "panelui-web/button";
import { Card } from "panelui-web/card";
import { Combobox } from "panelui-web/combobox";
import { Checkbox } from "panelui-web/checkbox";
import { Tabs } from "panelui-web/tabs";
import { Switch } from "panelui-web/switch";
import { Field } from "panelui-web/field";
import { Input } from "panelui-web/input";
import { Label } from "panelui-web/label";
import { Menu } from "panelui-web/menu";
import { readPresets, writePresets, type SitePreset } from "../lib/site-presets";
import type { DetectionMode } from "../../shared/jobs";
import { useCompactNavigation } from "../lib/useCompactNavigation";
import { api, json } from "../lib/api";

const modeDescriptions = {
  quick: "快速识别模型身份一致性，结果具有一定参考性。",
  advanced: "更完善的模型指纹探针与降智测试，可靠性较高。",
  full: "完整的模型测试，包括身份一致性、智力、安全与接口测试。",
} as const;

const defaultName = "默认";
const emptyPreset: SitePreset = { name: "", baseUrl: "", apiKey: "", model: "", models: [] };

export default function Detector({visible}: {visible: boolean}) {
  const {pathname} = useLocation();
  const navigate = useNavigate();
  const [mode, setMode] = useState<DetectionMode>(() => pathname === "/full" ? "advanced" : "quick");
  // Preserve old full-check bookmarks while keeping all modes on one page.
  useLayoutEffect(() => {
    if (pathname === "/full") {
      setMode("advanced");
      navigate("/probe", {replace:true});
    }
  }, [pathname, navigate]);
  const [tracked, setTracked] = useState<Partial<Record<DetectionMode, string>>>({});
  const focusNewPreset = useRef(false);
  const compact = useCompactNavigation();
  const signalArea = useRef<HTMLDivElement>(null);
  const formError = useRef<HTMLDivElement>(null);
  const [presets, setPresets] = useState(readPresets);
  const initialPreset = presets.find(p => p.name === defaultName) ?? emptyPreset;
  const [selectedPreset, setSelectedPreset] = useState<string | null>(defaultName);
  const [notice, setNotice] = useState("");
  const [providerName, setProviderName] = useState(initialPreset.name);
  const [baseUrl, setBaseUrl] = useState(initialPreset.baseUrl);
  const [apiKey, setApiKey] = useState(initialPreset.apiKey);
  const [model, setModel] = useState(initialPreset.model);
  const [models, setModels] = useState<string[]>(initialPreset.models);
  const [showKey, setShowKey] = useState(false);
  const [parallel, setParallel] = useState(true);
  const [counts,setCounts] = useState<Partial<Record<DetectionMode,number>>>({});
  useEffect(() => { api<Record<DetectionMode,number>>("/api/job-modes").then(setCounts).catch(()=>{}); },[]);
  const [consent, setConsent] = useState(false);
  const [submittingMode, setSubmittingMode] = useState<DetectionMode | null>(null);
  const [progress,setProgress]=useState<Partial<Record<DetectionMode,RunProgress>>>({});
  const [pausing,setPausing]=useState<Partial<Record<DetectionMode,boolean>>>({});
  const pauseInFlight=useRef(new Set<DetectionMode>());
  const running=!!tracked[mode] && ['queued','running','pausing'].includes(progress[mode]?.queueState??'queued');
  const busy = submittingMode !== null || running || !!pausing[mode];
  const onProgress=useCallback((next:RunProgress)=>{
    setProgress(previous=>({...previous,[mode]:next}));
    if(!['queued','running','pausing'].includes(next.queueState??'')) {
      setPausing(previous=>({...previous,[mode]:false}));
      pauseInFlight.current.delete(mode);
    }
  },[mode]);
  async function pause() {
    const id=tracked[mode];
    if(!id||pauseInFlight.current.has(mode))return;
    pauseInFlight.current.add(mode);
    setPausing(previous=>({...previous,[mode]:true}));setError('');
    try { await api('/api/runs/'+id+'/cancel',{...json({}),signal:AbortSignal.timeout(20000)}); }
    catch(failure){
      setError((failure as Error).message);
      setPausing(previous=>({...previous,[mode]:false}));pauseInFlight.current.delete(mode);
    }
  }
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const ticket = useRef("");
  useEffect(() => { ticket.current = ""; }, [mode, model, baseUrl, apiKey, providerName, parallel]);
  const configurationLocked = busy || fetching;

  function applyPreset(name: string | null, preset = presets.find(p => p.name === name) ?? emptyPreset) {
    setSelectedPreset(name);
    setProviderName(preset.name);
    setBaseUrl(preset.baseUrl);
    setApiKey(preset.apiKey);
    setModel(preset.model);
    setModels(preset.models);
    setShowKey(false);
    setNotice("");
    setError("");
  }

  function savePreset() {
    const name = providerName.trim();
    if (!name) return;
    const preset = {name, baseUrl: baseUrl.trim(), apiKey, models, model};
    const next = [...readPresets().filter(p => p.name !== name), preset];
    try {
      writePresets(next);
      setPresets(next);
      setSelectedPreset(name);
      setNotice("预设已保存到此浏览器。");
      setError("");
    } catch { setError("浏览器存储不可用，预设未保存。"); }
  }

  function deletePreset() {
    const next = readPresets().filter(p => p.name !== selectedPreset);
    try {
      writePresets(next);
      setPresets(next);
      // A saved configuration named 默认 can also be deleted to restore the empty default.
      const fallback = next.find(p => p.name === defaultName) ?? emptyPreset;
      applyPreset(defaultName, fallback);
      setNotice("预设已删除。");
    } catch { setError("浏览器存储不可用，预设未删除。"); }
  }

  async function fetchModels() {
    setError("");
    setFetching(true);
    try {
      const result = await api<{ models: string[] }>(
        "/api/models",
        json({ baseUrl, apiKey }),
      );
      setModels(result.models);
      if (result.models.length) requestAnimationFrame(() => document.getElementById("model")?.focus());
      if (!result.models.length) setError("未找到模型，请手动输入模型 ID。");
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setFetching(false);
    }
  }

  async function enqueue() {
    if (submitting.current || busy) return;
    submitting.current = true;
    setSubmittingMode(mode);
    setError("");
    const signal = signalArea.current;
    if (compact && signal) {
      (signal.querySelector(".bloub-avatar") ?? signal).scrollIntoView({
        block: "center",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    }
    ticket.current ||= crypto.randomUUID();
    try {
      const {id} = await api<{id:string}>("/api/jobs",json({id:ticket.current, mode, model, baseUrl, providerName, apiKey, parallel: mode === "quick" ? parallel : undefined}));
      ticket.current = "";
      setProgress(previous=>({...previous,[mode]:undefined}));
      setTracked(previous => ({...previous, [mode]: id}));
    } catch (failure) {
      setError((failure as Error).message);
      if (compact) requestAnimationFrame(() => {
        const alert = formError.current;
        if (alert?.getClientRects().length) alert.focus();
      });
    } finally {
      submitting.current = false;
      setSubmittingMode(null);
    }
  }

  return (
    <>
      <div className="page-heading">
        <h1>{t("模型一致性检测")}</h1>
      </div>

      <div className="detector-layout" data-detection-mode={mode} data-compact={compact || undefined}>
        <Card as="section" className="detector-card min-w-0 overflow-hidden">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (!consent || !model.trim()) return;
              void enqueue();
            }}
          >
            <Card.Content className="detector-fields">
              <div className="mode-settings">
              <div className="detector-preset-row">
              <Menu modal={false} onOpenChange={open => {
                if (open) { focusNewPreset.current = false; setPresets(readPresets()); }
              }}>
                <Menu.Trigger id="preset-trigger" disabled={configurationLocked}
                  aria-label={t("配置预设，当前：{0}", {0:selectedPreset === defaultName ? t(defaultName) : selectedPreset ?? t("新预设")})}
                  render={<Button type="button" size="sm" variant="outline" className="preset-trigger" />}>
                  <span>{selectedPreset === defaultName ? t(defaultName) : selectedPreset ?? t("新预设")}</span><ChevronDown aria-hidden="true" size={14}/>
                </Menu.Trigger>
                <Menu.Content align="start" className="preset-menu" aria-label={t("配置预设")}
                  finalFocus={() => focusNewPreset.current ? document.getElementById("provider") : true}>
                  {[defaultName, ...presets.map(p => p.name).filter(name => name !== defaultName)].map(name => (
                    <Menu.Item key={name} onClick={() => applyPreset(name)}>
                      <span className="min-w-0 flex-1 truncate">{name === defaultName ? t(defaultName) : name}</span>
                      {name === selectedPreset && <Check aria-label={t("当前预设")} size={15}/>}
                    </Menu.Item>
                  ))}
                  <Menu.Separator/>
                  <Menu.Item onClick={() => { focusNewPreset.current = true; applyPreset(null); }}><Plus size={15}/>{t("新建预设")}</Menu.Item>
                  {presets.some(p => p.name === selectedPreset) && <Menu.Item variant="destructive" onClick={deletePreset}>
                    <Trash2 size={15}/>{t("删除当前预设")}</Menu.Item>}
                </Menu.Content>
              </Menu>
              <Tabs className="detection-mode-tabs" data-mode={mode} variant="segmented" value={mode}
                onValueChange={value => {setMode(value as DetectionMode); setError("");}}>
                <Tabs.List aria-label={t("检测模式")}>
                  {([['quick','快速'],['advanced','高级'],['full','完整']] as const).map(([value,label]) =>
                    <Tabs.Trigger key={value} value={value} disabled={configurationLocked}>{t(label)}</Tabs.Trigger>)}
                </Tabs.List>
              </Tabs>
              </div>
              <p className="mode-description" aria-live="polite">{t(modeDescriptions[mode])}</p>
              </div>
              <div className="relay-fields">
                <Field name="provider" disabled={configurationLocked}>
                  <Field.Label>{t("站点")}</Field.Label>
                  <Input.Group size="md">
                    <Input id="provider" size="md" placeholder={t("中转站名称")} value={providerName} maxLength={60}
                      disabled={configurationLocked} onChange={event => {setProviderName(event.target.value); setNotice("");}} />
                    {providerName.trim() && (
                      <Input.Addon align="end"><Button type="button" variant="ghost" size="sm" className="save-preset" disabled={configurationLocked}
                        aria-label={t("保存到本地预设（含 Key）")} title={t("保存到本地预设（含 Key）")} onClick={savePreset}>{t("保存")}</Button></Input.Addon>
                    )}
                  </Input.Group>
                </Field>
                <Field name="baseurl" disabled={configurationLocked}>
                  <Field.Label>Base URL</Field.Label>
                  <Input
                    id="baseurl"
                    size="md"
                    placeholder="https://api.example.com/v1"
                    type="url"
                    value={baseUrl}
                    required
                    disabled={configurationLocked}
                    onChange={(event) => {
                      setBaseUrl(event.target.value);
                      setModels([]);
                    }}
                  />
                </Field>
              </div>

              {notice && <p role="status" className="text-xs text-brand-ink">{t(notice)}</p>}

              <Field name="apikey" disabled={busy}>
                <Field.Label>API Key</Field.Label>
                <Input.Group size="md">
                  <Input
                    id="apikey"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="sk-…"
                    type={showKey ? "text" : "password"}
                    value={apiKey}
                    disabled={busy || fetching}
                    required
                    onChange={(event) => { setApiKey(event.target.value); setModels([]); }}
                  />
                  <Input.Addon align="end" className="pe-1.5 gap-0">
                    {apiKey && <Button type="button" variant="ghost" size="icon-sm" disabled={configurationLocked}
                      aria-label={t("清空密钥")} onClick={() => {setApiKey("");setModels([]);setShowKey(false);document.getElementById("apikey")?.focus();}}>
                      <X size={14}/>
                    </Button>}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={showKey ? t("隐藏密钥") : t("显示密钥")}
                      onClick={() => setShowKey(!showKey)}
                    >
                      {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                    </Button>
                  </Input.Addon>
                </Input.Group>
              </Field>

              <Field name="model" className="model-field" disabled={configurationLocked}>
                <Field.Label>{t("模型")}</Field.Label>
                <div className="model-controls">
                  {models.length ? (
                    <Combobox
                      id="model"
                      className="min-w-0 flex-1"
                      accessibilityLabel={t("模型")}
                      placeholder={t("服务商的模型 ID 或别名")}
                      value={model || undefined}
                      inputValue={model}
                      onInputValueChange={setModel}
                      onValueChange={value => setModel(value ?? "")}
                      allowCustomValue
                      openOnFocus
                      disabled={configurationLocked}
                      emptyMessage={t("使用输入的模型 ID")}
                    >
                      {models.map(id => <Combobox.Item key={id} value={id} label={id} />)}
                    </Combobox>
                  ) : (
                    <Input
                      id="model"
                      size="md"
                      className="min-w-0 flex-1"
                      placeholder={t("服务商的模型 ID 或别名")}
                      value={model}
                      required
                      disabled={configurationLocked}
                      onChange={event => setModel(event.target.value)}
                    />
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="md"
                    className="fetch-model shrink-0 rounded-lg px-3 text-sm"
                    loading={fetching}
                    disabled={!baseUrl || !apiKey || configurationLocked}
                    onClick={() => void fetchModels()}
                  >
                    <RefreshCw size={14} />{t("获取模型")}</Button>
                </div>
              </Field>

              <div className="detection-options">
                <div className="sampling-switch">
                  <Switch id="parallel-requests" label={t("并发请求")} checked={mode === "quick" && parallel}
                    onCheckedChange={setParallel} disabled={configurationLocked || mode !== "quick"} />
                  <Label htmlFor="parallel-requests" disabled={mode !== "quick"}>{t("并发请求")}</Label>
                </div>
                {counts[mode] && <span className="text-xs text-muted-foreground">{t("{0} 项测试",{0:counts[mode]!})}</span>}
              </div>
            </Card.Content>

            <Card.Footer
              variant="panel"
              className="detector-footer flex-col items-stretch"
            >
              <Label className="cursor-pointer items-start gap-2.5 text-xs font-normal leading-relaxed text-muted-foreground">
                <Checkbox
                  checked={consent}
                  onCheckedChange={(checked) => setConsent(Boolean(checked))}
                  disabled={busy}
                  className="mt-0.5"
                />
                <span>{t("我同意承担检测费用，并同意公开检测结果（不包括 API Key）")}</span>
              </Label>

              {error && (
                <Alert ref={formError} tabIndex={-1} variant="plain" tone="destructive">
                  <Alert.Icon />
                  <Alert.Description className="text-foreground">
                    {t(error)}
                  </Alert.Description>
                </Alert>
              )}

              <div className="flex flex-wrap items-center gap-3">
                <DetectionButton state={pausing[mode]||progress[mode]?.queueState==='pausing'?'pausing':submittingMode===mode?'starting':running?'running':'idle'}
                  disabled={fetching || busy || !consent || !model.trim() || !apiKey || !baseUrl} onPause={()=>void pause()}/>

              </div>
            </Card.Footer>
          </form>
        </Card>

        <div className="fingerprint-column" ref={signalArea}>
          <FingerprintSignal mode={mode} runId={tracked[mode]} visible={visible} submitting={submittingMode === mode} pausing={!!pausing[mode]} onProgress={onProgress} />
        </div>
      </div>
    </>
  );
}
