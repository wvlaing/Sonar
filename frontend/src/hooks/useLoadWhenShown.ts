import { useEffect, useRef, useState } from "react";
import { getJSON } from "../api";

/** Reads `url` once at start, so the first visit isn't empty, then again each time the
 *  tab is shown, so what the tab shows follows edits made elsewhere. A new `version`
 *  also re-reads, for edits made while the tab is showing. `data` is null
 *  until the first read lands. */
export function useLoadWhenShown<T>(
  url: string,
  visible: boolean,
  version = 0
) {
  const [data, setData] = useState<T | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    if (!visible && loaded.current) return;
    let stale = false;
    getJSON<T>(url)
      .then((res) => {
        if (stale) return;
        loaded.current = true;
        setData(res);
        setLoadFailed(false);
      })
      .catch((err) => {
        console.error(err);
        if (!stale) setLoadFailed(true);
      });
    return () => {
      stale = true;
    };
  }, [url, visible, version]);

  return { data, setData, loadFailed };
}
