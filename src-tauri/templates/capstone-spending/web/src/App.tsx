import { useEffect, useState } from "react";
// Asks the API whether it and its database are up, through Vite's proxy.
function ApiStatus() {
  const [status, setStatus] = useState("checking");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: { status: string }) => setStatus(body.status))
      .catch(() => {
        if (!controller.signal.aborted) setStatus("not reachable");
      });
    return () => controller.abort();
  }, []);
  return <p>API: {status}</p>;
}
export default function App() {
  return (
    <main>
      <h1>Spending tracker</h1>
      <p>Hello from Hobby Hub!</p>
      <ApiStatus />
    </main>
  );
}
