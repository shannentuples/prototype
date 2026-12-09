/**
 * Foundation UI only — intentionally small.
 * When the interview prompt arrives, extend this page (or split into components)
 * rather than rewriting the API wiring.
 */
import { useEffect, useState } from "react";

import {
  askClaude,
  checkHealth,
  extractPdf,
  getApiBaseLabel,
  getStoredApiBase,
  getStoredApiToken,
  saveApiSettings,
} from "./api";
import "./App.css";

type Results = {
  title: string;
  body: string;
};

type PdfContext = {
  filename: string;
  text: string;
  numpages: number;
};

function App() {
  const [prompt, setPrompt] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [pdfContext, setPdfContext] = useState<PdfContext | null>(null);
  const [results, setResults] = useState<Results | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"ask" | "extract" | null>(null);
  const [backendOk, setBackendOk] = useState<boolean | null>(null);
  const [apiBaseInput, setApiBaseInput] = useState(() => getStoredApiBase());
  const [apiTokenInput, setApiTokenInput] = useState(() => getStoredApiToken());
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [apiLabel, setApiLabel] = useState(() => getApiBaseLabel());

  function refreshHealth() {
    setBackendOk(null);
    checkHealth()
      .then((health) => setBackendOk(Boolean(health.ok)))
      .catch(() => setBackendOk(false));
  }

  useEffect(() => {
    refreshHealth();
  }, []);

  function onSaveSettings(event: React.FormEvent) {
    event.preventDefault();
    saveApiSettings(apiBaseInput, apiTokenInput);
    setApiLabel(getApiBaseLabel());
    setSettingsSaved(true);
    refreshHealth();
  }

  async function ensurePdfContext(selected: File | null): Promise<PdfContext | null> {
    if (!selected) return pdfContext;

    if (pdfContext && pdfContext.filename === selected.name && pdfContext.text) {
      return pdfContext;
    }

    const data = await extractPdf(selected);
    const next: PdfContext = {
      filename: data.filename,
      text: data.text,
      numpages: data.numpages,
    };
    setPdfContext(next);
    return next;
  }

  async function onAsk(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setBusy("ask");
    try {
      const context = await ensurePdfContext(file);
      const data = await askClaude(prompt, {
        context: context?.text || undefined,
        filename: context?.filename || undefined,
      });
      const withDoc = context?.filename ? ` using ${context.filename}` : "";
      setResults({
        title: `Claude reply (${data.model})${withDoc}`,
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
      const next: PdfContext = {
        filename: data.filename,
        text: data.text,
        numpages: data.numpages,
      };
      setPdfContext(next);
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
          Upload a PDF, ask Claude about it, and inspect the response. Ask
          automatically includes the uploaded document as context.
        </p>
        <p className="status" role="status">
          Backend:{" "}
          {backendOk === null
            ? "checking…"
            : backendOk
              ? "reachable"
              : "unreachable (check API settings / backend)"}
          {" · API: "}
          {apiLabel}
        </p>
      </header>

      <aside className="panel notice" aria-label="Privacy notice">
        <h2>Before you upload</h2>
        <p className="hint">
          Prompts and PDF text leave this browser and go to the API host you
          configure below (your backend). That backend may send them to Anthropic
          Claude to generate an answer. This page does not keep your files after
          the request. Do not upload documents you are not allowed to share with
          that backend or with Anthropic.
        </p>
      </aside>

      <form className="panel settings" onSubmit={onSaveSettings}>
        <h2>API settings</h2>
        <p className="hint">
          Published builds do not ship a backend URL or access token. Paste your
          API host and the same <code>INTERVIEW_API_TOKEN</code> you set on the
          server. Values stay in this browser tab only (session storage).
          Locally you can leave both blank to use the Vite proxy.
        </p>
        <label className="field">
          <span>API base URL</span>
          <input
            type="url"
            value={apiBaseInput}
            onChange={(event) => {
              setApiBaseInput(event.target.value);
              setSettingsSaved(false);
            }}
            placeholder="https://your-api-host.example.com"
            autoComplete="off"
          />
        </label>
        <label className="field">
          <span>Access token</span>
          <input
            type="password"
            value={apiTokenInput}
            onChange={(event) => {
              setApiTokenInput(event.target.value);
              setSettingsSaved(false);
            }}
            placeholder="Same value as INTERVIEW_API_TOKEN"
            autoComplete="off"
          />
        </label>
        <button type="submit">Save for this tab</button>
        {settingsSaved ? <p className="hint">Saved in session storage.</p> : null}
      </form>

      <section className="grid">
        <form className="panel" onSubmit={onExtract}>
          <h2>1. PDF upload</h2>
          <p className="hint">
            Extract text now, or just pick a file — Ask will extract and use it.
          </p>
          <input
            type="file"
            accept="application/pdf,.pdf"
            onChange={(event) => {
              const next = event.target.files?.[0] ?? null;
              setFile(next);
              setPdfContext(null);
            }}
          />
          {pdfContext ? (
            <p className="hint">
              Ready: {pdfContext.filename} ({pdfContext.numpages} page
              {pdfContext.numpages === 1 ? "" : "s"},{" "}
              {pdfContext.text.length.toLocaleString()} chars)
            </p>
          ) : file ? (
            <p className="hint">Selected: {file.name} (not extracted yet)</p>
          ) : null}
          <button type="submit" disabled={busy !== null}>
            {busy === "extract" ? "Extracting…" : "Extract text"}
          </button>
        </form>

        <form className="panel" onSubmit={onAsk}>
          <h2>2. Ask Claude</h2>
          <p className="hint">
            Sends your prompt
            {file || pdfContext
              ? " with PDF text as context"
              : " (add a PDF in step 1 to ground the answer)"}{" "}
            to your configured API.
          </p>
          <textarea
            value={prompt}
            onChange={(event) => setPrompt(event.target.value)}
            placeholder={
              file || pdfContext
                ? "Ask a question about the uploaded PDF…"
                : "Type a prompt (optionally upload a PDF first)…"
            }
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
