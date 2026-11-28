import { t, useLanguage } from "./lib/i18n";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Link, Route, Routes, useLocation } from "react-router-dom";
import { flushSync } from "react-dom";
import { Moon, Sun, Github } from "lucide-react";
import { Alert } from "panelui-web/alert";
import { Button } from "panelui-web/button";
import { LanguageMenu } from "./components/LanguageMenu";
import { AppNavigation } from "./components/AppNavigation";
import { useBrandFit } from "./lib/useBrandFit";
import { useScrollActivity } from "./lib/useScrollActivity";
import { Spinner } from "panelui-web/spinner";
import { api } from "./lib/api";
import { transitionTheme, type Theme } from "./lib/theme";
import { updatePageSeo } from "./lib/seo";
import type { SiteConfig } from "../shared/types";

const AnimationPreview = import.meta.env.DEV ? lazy(()=>import('./pages/AnimationPreview')) : null;
const Detector = lazy(() => import('./pages/Detector'));
const History = lazy(() => import('./pages/History'));
const Admin = lazy(() => import('./pages/Admin'));
const Status = lazy(() => import('./pages/Status'));
const Leaderboard = lazy(() => import('./pages/Leaderboard'));
function BrandWordmark() {
  return (
    <span className="brand-wordmark">
      <span className="brand-molly">Molly</span>
      <span className="brand-probe">Probe</span>
    </span>
  );
}

function RouteSurface({path,children}: {path: string; children: ReactNode}) {
  const content = useRef<HTMLDivElement>(null);
  const previous = useRef(path);
  useLayoutEffect(() => {
    if (previous.current === path) return;
    previous.current = path;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const transition = content.current?.animate(
      [{opacity: .6, transform: "translateY(4px)"}, {opacity: 1, transform: "translateY(0)"}],
      {duration: 180, easing: "ease-out"}
    );
    return () => transition?.cancel();
  }, [path]);
  return <div ref={content} className="route-surface">{children}</div>;
}

export default function App() {
  const language = useLanguage();
  const header = useBrandFit(language);
  const [config, setConfig] = useState<SiteConfig | null>(null);
  const location = useLocation();
  const onDetector = ["/", "/probe", "/full"].includes(location.pathname);
  const [visitedDetector, setVisitedDetector] = useState(onDetector);
  useEffect(() => { if (onDetector) setVisitedDetector(true); }, [onDetector]);
  const [theme, setTheme] = useState<Theme>(() => document.documentElement.classList.contains("dark") ? "dark" : "light");
  useScrollActivity();

  useEffect(() => {
    api<SiteConfig>("/api/config").then(setConfig).catch(() => {});
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [location.pathname]);
  useEffect(() => {
    updatePageSeo(location.pathname);
    if(import.meta.env.DEV&&location.pathname==='/dev/animations')document.title='动画预览 - MollyProbe';
  }, [location.pathname, language]);
  const nextTheme = theme === "light" ? "dark" : "light";
  const themeAction = theme === "light" ? t("切换到深色模式") : t("切换到浅色模式");

  return (
      <div className="app-shell">
        <header className="app-header">
          <div ref={header} className="header-inner">
            <Link className="brand" to="/" aria-label={t("MollyProbe 首页")}>
              <img
                src="/branding/mollyprobe.webp"
                alt=""
                width="34"
                height="34"
              />
              <BrandWordmark />
            </Link>
            <AppNavigation>
              <a className="theme-toggle github-link" href="https://github.com/ititrica/MollyProbe" target="_blank" rel="noopener noreferrer"
                aria-label={t("GitHub 源码")} title={t("GitHub 源码")}><Github aria-hidden="true" size={18}/></a>
              <LanguageMenu/>
              <Button
                type="button"
                variant="ghost"
                className="theme-toggle"
                aria-label={themeAction}
                title={themeAction}
                onClick={(event) => {
                  void transitionTheme(nextTheme, event.currentTarget, () => flushSync(() => setTheme(nextTheme)));
                }}
              >
                {theme === "light" ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
              </Button>
            </AppNavigation>
          </div>
        </header>

        <main className="app-main">
          {config?.announcement && (
            <Alert variant="plain" tone="neutral" className="mb-6">
              <Alert.Icon />
              <Alert.Description className="text-foreground">
                {config.announcement}
              </Alert.Description>
            </Alert>
          )}
          <Suspense
            fallback={
              <div className="flex items-center justify-center gap-2.5 py-20 text-sm text-muted-foreground">
                <Spinner size="sm" />
                <span>{t("加载中…")}</span>
              </div>
            }
          >
            <RouteSurface path={location.pathname}>
              {(visitedDetector || onDetector) && <div hidden={!onDetector}><Detector visible={onDetector} /></div>}
              <Routes>
                {AnimationPreview && <Route path="/dev/animations" element={<AnimationPreview/>}/>}
                <Route path="/" element={<></>} />
                <Route path="/probe" element={<></>} />
                <Route path="/full" element={<></>} />
                <Route path="/history" element={<History />} />
                <Route path="/reports/:id" element={<History />} />
                <Route path="/rank" element={<Leaderboard />} />
                <Route path="/status" element={<Status />} />
                <Route path="/leaderboard" element={<Leaderboard />} />
                <Route path="/admin" element={<Admin />} />
                <Route
                  path="*"
                  element={
                    <div className="flex flex-col items-center justify-center gap-4 py-20 text-center">
                      <h1 className="text-xl font-semibold">{t("页面不存在")}</h1>
                      <Button variant="outline" size="sm" render={<Link to="/" />}>{t("返回首页")}</Button>
                    </div>
                  }
                />
              </Routes>
            </RouteSurface>
          </Suspense>
        </main>

        <footer className="app-footer">
          <span className="font-medium text-foreground/80">
            Molly<span className="text-brand-ink">Probe</span>
          </span>
        </footer>
      </div>
  );
}
