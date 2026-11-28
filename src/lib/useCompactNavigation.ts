import { useSyncExternalStore } from "react";

const compactHeader = window.matchMedia("(max-width: 840px), (pointer: coarse) and (max-width: 900px)");
function subscribeLayout(update: () => void) {
  compactHeader.addEventListener("change", update);
  return () => compactHeader.removeEventListener("change", update);
}

export function useCompactNavigation() {
  return useSyncExternalStore(subscribeLayout, () => compactHeader.matches);
}
