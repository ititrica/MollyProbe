import { useEffect } from "react";

/** Keep scrollbar geometry fixed; only its colour changes while scrolling. */
export function useScrollActivity() {
  useEffect(() => {
    const root = document.documentElement;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      root.dataset.scrolling = "";
      clearTimeout(timer);
      timer = setTimeout(() => root.removeAttribute("data-scrolling"), 700);
    };

    // Capture also covers scrollable tables and portalled panels.
    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener("scroll", onScroll, true);
      clearTimeout(timer);
      root.removeAttribute("data-scrolling");
    };
  }, []);
}
