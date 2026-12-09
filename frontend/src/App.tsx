/**
 * Foundation UI only — intentionally small.
 * When the interview prompt arrives, extend this page (or split into components)
 * rather than rewriting the API wiring.
 */
import { useEffect, useState } from "react";

import { askClaude, checkHealth, extractPdf } from "./api";
import "./App.css";

type Results = {
  title: string;
  body: string;
};

function App() {
  const [prompt, setPrompt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"ask" | "extract" | null>(null);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [hasKey, setHasKey] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    checkHealth()
      .then((health) => {
        if (cancelled) return;
        setBackendOk(Boolean(health.ok));
        setHasKey(Boolean(health.hasAnthropicKey));
      })
      .catch(() => {
        if (cancelled) return;
        setBackendOk(false);
        setHasKey(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function onAsk(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy("ask");
    try {
      const data = await askClaude(prompt);
      setResults({
        title: `Claude reply (${data.model})`,
        body: data.answer,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ask failed.");
    } finally {
      setBusy(null);
    }
  }

  async function onExtract(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (!file) {
      setError("Choose a PDF first.");
      return;
    }

    setBusy("extract");
    try {
      const data = await extractPdf(file);
      setResults({
        title: `Extracted text from ${data.filename} (${data.numpages} page${data.numpages === 1 ? "" : "s"})`,
        body: data.text || "(No text found in this PDF.)",
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Extract failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="page">
      <header className="header">
        <p className="eyebrow">Interview AI starter</p>
        <h1>Prototype foundation</h1>
        <p className="lede">
          Upload a PDF, send a prompt to Claude, and inspect the response.
          This page is the thin foundation — swap in product logic when the
          interview prompt arrives.
        </p>
        <p className="status" role="status">
          Backend:{" "}
          {backendOk === null
            ? "checking…"
            : backendOk
              ? "reachable"
              : "unreachable (start /backend)"}
          {hasKey === null
            ? ""
            : hasKey
              ? " · Anthropic key loaded"
              : " · Anthropic key missing"}
        </p>
      </header>

      <section className="grid">
        <form className="panel" onSubmit={onExtract}>
          <h2>1. PDF upload</h2>
          <p className="hint">Calls <code>POST /api/extract-pdf</code></p>
          <input
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
          />
          <button type="submit" disabled={busy !== null}>
            {busy === "extract" ? "Extracting…" : "Extract text"}
          </button>
        </form>

        <form className="panel" onSubmit={onAsk}>
          <h2>2. Ask Claude</h2>
          <p className="hint">Calls <code>POST /api/ask</code></p>
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder="Type a prompt…"
            rows={8}
            required
          />
          <button type="submit" disabled={busy !== null || !prompt.trim()}>
            {busy === "ask" ? "Asking…" : "Send prompt"}
          </button>
        </form>
      </section>

      <section className="panel results">
        <h2>3. Results</h2>
        {error ? <p className="error">{error}</p> : null}
        {results ? (
          <>
            <h3>{results.title}</h3>
            <pre>{results.body}</pre>
          </>
        ) : (
          <p className="hint">Results from extract or ask will show up here.</p>
        )}
      </section>
    </main>
  );
}

export default App;
