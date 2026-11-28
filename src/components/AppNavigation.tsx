import { t } from "../lib/i18n";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Menu as MenuIcon } from "lucide-react";
import { Button } from "panelui-web/button";
import { Menu } from "panelui-web/menu";
import { NavigationMenu } from "panelui-web/navigation-menu";
import { useCompactNavigation } from "../lib/useCompactNavigation";

const destinations = [
  { path: "/probe", label: "模型一致性检测" },
  { path: "/history", label: "检测记录" },
  { path: "/rank", label: "排行榜" },
  { path: "/status", label: "Status" },
] as const;

function DesktopNavigation({current}: {current: string}) {
  const pill = useRef<HTMLLIElement>(null);
  useLayoutEffect(() => {
    const marker = pill.current;
    const list = marker?.parentElement;
    const link = list?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!marker || !list || !link) return;
    const measure = () => {
      const box = link.getBoundingClientRect();
      marker.style.setProperty("--pill-x", (box.left - list.getBoundingClientRect().left + list.scrollLeft) + "px");
      marker.style.setProperty("--pill-width", box.width + "px");
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(link);
    return () => observer.disconnect();
  },[current]);

  return <NavigationMenu variant="island" className="site-navigation" barClassName="h-auto p-1" aria-label={t("主导航")}>
    <NavigationMenu.List>
      <li ref={pill} aria-hidden="true" role="presentation" className="nav-current-pill"
        hidden={!destinations.some(item => item.path === current)}/>
      {destinations.map(({path,label}) => <NavigationMenu.Item key={path}>
        <NavigationMenu.Link active={path === current} aria-current={path === current ? "page" : undefined}
          render={<Link to={path}/>}>{t(label)}</NavigationMenu.Link>
      </NavigationMenu.Item>)}
    </NavigationMenu.List>
  </NavigationMenu>;
}

function MobileNavigation({current}: {current: string}) {
  const [open,setOpen] = useState(false);
  const {key} = useLocation();
  useEffect(() => { setOpen(false); },[key]);
  return <Menu open={open} onOpenChange={setOpen} modal={false}>
    <Menu.Trigger render={<Button type="button" variant="ghost" className="nav-toggle"/>}
      aria-label={open ? t("收起导航") : t("展开导航")}>
      <MenuIcon aria-hidden="true" size={22}/>
    </Menu.Trigger>
    <Menu.Content align="end" sideOffset={5} className="mobile-navigation" aria-label={t("主导航")}>
      {destinations.map(({path,label},index) => (
        <Menu.Item key={path} className="mobile-nav-link" style={{"--item-order": index} as CSSProperties}
          render={<Link to={path} aria-current={current === path ? "page" : undefined}/>}>{t(label)}</Menu.Item>
      ))}
    </Menu.Content>
  </Menu>;
}

export function AppNavigation({children}: {children: ReactNode}) {
  const compact = useCompactNavigation();
  const {pathname} = useLocation();
  const current = pathname === "/" || pathname === "/full" ? "/probe" : pathname === "/leaderboard" ? "/rank"
    : pathname.startsWith("/reports/") ? "/history" : pathname;
  return <>
    {!compact && <DesktopNavigation current={current}/>}
    <div className="header-actions">{children}
    {compact && <MobileNavigation current={current}/>}</div>
  </>;
}
