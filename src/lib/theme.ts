export type Theme = "light" | "dark";

const storageKey = "mollyprobe.theme";
const queryKey = "mp-theme";

function isTheme(value: string | null): value is Theme {
  return value === "light" || value === "dark";
}

export function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  // Explicitly repaint the viewport canvas, including reserved scrollbar gutters.
  root.style.backgroundColor = getComputedStyle(root).getPropertyValue("--background").trim();
  root.style.colorScheme = theme;
}

let changingTheme = false;

export async function transitionTheme(theme: Theme, button: HTMLElement, update: () => void) {
  if (changingTheme) return;
  const commit = () => { saveTheme(theme); update(); };
  if (!document.startViewTransition || matchMedia("(prefers-reduced-motion: reduce)").matches) {
    commit();
    return;
  }
  changingTheme = true;
  const root = document.documentElement;
  const bounds = button.getBoundingClientRect();
  const viewport = root.getBoundingClientRect();
  const x = bounds.left + bounds.width / 2;
  const y = bounds.top + bounds.height / 2;
  // innerWidth includes both reserved gutters; overscan avoids a one-pixel rim.
  const radius = Math.ceil(Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))) + 2;
  root.style.setProperty("--theme-gutter-left", `${Math.max(0, viewport.left)}px`);
  root.style.setProperty("--theme-gutter-right", `${Math.max(0, innerWidth - viewport.right)}px`);
  root.classList.add("theme-changing");
  try {
    const transition = document.startViewTransition(commit);
    try {
      await transition.ready;
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 560, easing: "cubic-bezier(.4,0,.2,1)", pseudoElement: "::view-transition-new(root)" },
      );
    } catch {
      // Hidden tabs and interrupted snapshots still commit the requested theme.
      transition.skipTransition();
    }
    await transition.finished;
  } catch {
    commit();
  } finally {
    root.classList.remove("theme-changing");
    root.style.removeProperty("--theme-gutter-left");
    root.style.removeProperty("--theme-gutter-right");
    changingTheme = false;
  }
}

export function saveTheme(theme: Theme) {
  applyTheme(theme);
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // The in-memory choice still works if the browser blocks local storage.
  }
}

export function initializeTheme() {
  const url = new URL(location.href);
  const incoming = url.searchParams.get(queryKey);
  if (isTheme(incoming)) {
    saveTheme(incoming);
    url.searchParams.delete(queryKey);
    history.replaceState(history.state, "", url);
    return;
  }
  let theme: Theme = "light";
  try {
    const stored = localStorage.getItem(storageKey);
    if (isTheme(stored)) theme = stored;
  } catch {
    // A first visit and a storage-restricted visit use the light palette.
  }
  applyTheme(theme);
}
