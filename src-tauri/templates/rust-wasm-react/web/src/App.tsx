import { useEffect, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import init, { summary } from "../../csv-stats/pkg/csv_stats.js";
import type { Reply, Summary } from "./messages.ts";
type Result = Reply & { where: string };
// Picks a readings CSV and summarizes it with the csv-stats WebAssembly
// module, either in the Web Worker (src/worker.ts) or on this page.
export default function App() {
  const worker = useRef<Worker | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    w.addEventListener("message", (event: MessageEvent<Reply>) => {
      setBusy(false);
      setResult({ ...event.data, where: "in the worker" });
    });
    worker.current = w;
    return () => w.terminate();
  }, []);
  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    setResult(null);
    setText(file ? await file.text() : null);
  }
  function inWorker() {
    if (text === null || worker.current === null) return;
    setBusy(true);
    worker.current.postMessage(text);
  }
  async function onPage() {
    if (text === null) return;
    await init();
    const started = performance.now();
    try {
      const s = summary(text) as Summary;
      setResult({ ok: true, summary: s, ms: performance.now() - started, where: "on the page" });
    } catch (e) {
      setResult({ ok: false, error: e instanceof Error ? e.message : String(e), where: "on the page" });
    }
  }
  return (
    <main>
      <h1>CSV stats</h1>
      <label>
        Readings CSV <input type="file" accept=".csv,text/csv" onChange={pick} />
      </label>
      <p>
        <button type="button" disabled={text === null || busy} onClick={inWorker}>
          Summarize in the worker
        </button>{" "}
        <button type="button" disabled={text === null || busy} onClick={onPage}>
          Summarize on this page
        </button>
      </p>
      <p>The clock below keeps ticking only while the page is free.</p>
      <Clock />
      {busy && <p>Working...</p>}
      {result?.ok === true && (
        <p>
          {result.summary.rows} rows from {result.summary.stations} stations, mean {result.summary.meanC.toFixed(1)} °C,
          in {result.ms.toFixed(0)} ms {result.where}.
        </p>
      )}
      {result?.ok === false && <p role="alert">{result.error}</p>}
    </main>
  );
}
function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 100);
    return () => clearInterval(id);
  }, []);
  return <p>{now.toLocaleTimeString()}.{String(now.getMilliseconds()).padStart(3, "0").slice(0, 1)}</p>;
}
