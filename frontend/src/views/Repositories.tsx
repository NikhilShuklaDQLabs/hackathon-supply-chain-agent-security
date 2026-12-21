import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { useReviews } from "../state";
import type { ScanResult, ScanSide } from "../types";
import { Chip, Panel, shortHash } from "../components/ui";
import { PageTitle } from "./shared";
import { isInPresentationSession } from "../workspaceMode";

function Side({ title, side }: { title: string; side: ScanSide }) {
  return (
    <Panel
      title={`${title}: ${side.ref}`}
      actions={
        <Chip tone={side.generated_manifest ? "review" : "pass"}>
          {side.generated_manifest ? "manifest generated" : "manifest found"}
        </Chip>
      }
    >
      <div className="mono mb-3 text-xs text-slate-500">
        commit {side.commit === "working-tree" ? side.commit : side.commit.slice(0, 12)} · {side.file_count} files
        {side.manifest_source ? ` · ${side.manifest_source}` : ""}
      </div>
      {side.manifest.components.length === 0 ? (
        <p className="text-sm text-slate-400">No AI components discovered.</p>
      ) : (
        <table className="data">
          <thead>
            <tr>
              <th>Type</th>
              <th>Component</th>
              <th>Artifact</th>
            </tr>
          </thead>
          <tbody>
            {side.manifest.components.map((component) => (
              <tr key={component.id}>
                <td>{component.type}</td>
                <td>
                  <div className="text-white">
                    {component.name} <span className="text-slate-500">v{component.version}</span>
                  </div>
                  <div className="mono text-xs text-slate-500">{component.source}</div>
                </td>
                <td className="mono text-xs text-slate-400">{component.artifact}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-3 text-xs text-slate-500">
        Trusted manifest: {side.trusted_manifest ?? "not found in repository"} · verification records: {side.verification_records.length}
      </div>
      {side.unclassified.length > 0 && (
        <details className="mt-3 text-xs text-slate-400">
          <summary className="cursor-pointer">{side.unclassified.length} files not classified as AI components</summary>
          <ul className="mono mt-2 max-h-40 space-y-0.5 overflow-auto">
            {side.unclassified.map((file) => (
              <li key={file}>{file}</li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

export default function Repositories() {
  const { setReview, reviews, selectReview } = useReviews();
  const navigate = useNavigate();
  const [location, setLocation] = useState("");
  const [baseRef, setBaseRef] = useState("");
  const [headRef, setHeadRef] = useState("");
  const [mode, setMode] = useState("scripted");
  const [liveAvailable, setLiveAvailable] = useState(false);
  const [refs, setRefs] = useState<{ branches: string[]; tags: string[] } | null>(null);
  const [scan, setScan] = useState<ScanResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.health().then((health) => setLiveAvailable(health.live_agent_configured)).catch(() => undefined);
  }, []);

  const loadRefs = async () => {
    if (!location.trim()) return;
    setError(null);
    try {
      const result = await api.refs(location.trim());
      setRefs(result);
      if (!baseRef && result.tags[0]) setBaseRef(result.tags[0]);
      if (!headRef) setHeadRef(result.branches.find((b) => !b.includes("/")) ?? result.branches[0] ?? "HEAD");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await api.scan(location.trim(), baseRef.trim(), headRef.trim(), mode);
      setScan(result.scan);
      setReview(result.review);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const repositoryReviews = reviews.filter((review) => review.source && isInPresentationSession(review.created_at));

  return (
    <div className="space-y-4">
      <PageTitle
        title="Connect repository"
        subtitle="Read an agent repository at two Git refs, discover its models, datasets, prompts and MCP tools, and run the release review. The source repository is not modified."
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 xl:grid-cols-[420px_minmax(0,1fr)]">
        <Panel title="Repository">
          <form
            className="space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              void run();
            }}
          >
            <label className="block text-sm">
              <span className="mb-1 block text-slate-400">Local path or GitHub URL</span>
              <input
                className="input-rg mono"
                placeholder="/path/to/agent-repo or https://github.com/owner/repo"
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                onBlur={() => void loadRefs()}
                required
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-sm">
                <span className="mb-1 block text-slate-400">Base ref</span>
                <input className="input-rg mono" list="repo-refs" value={baseRef} onChange={(event) => setBaseRef(event.target.value)} placeholder="v1" required />
              </label>
              <label className="block text-sm">
                <span className="mb-1 block text-slate-400">Head ref</span>
                <input className="input-rg mono" list="repo-refs" value={headRef} onChange={(event) => setHeadRef(event.target.value)} placeholder="main" required />
              </label>
            </div>
            <datalist id="repo-refs">
              {[...(refs?.branches ?? []), ...(refs?.tags ?? [])].map((ref) => (
                <option key={ref} value={ref} />
              ))}
            </datalist>
            {refs && (
              <div className="text-xs text-slate-500">
                {refs.branches.length} branches · {refs.tags.length} tags
              </div>
            )}
            <label className="block text-sm">
              <span className="mb-1 block text-slate-400">Agent under test</span>
              <select className="input-rg" value={mode} onChange={(event) => setMode(event.target.value)}>
                <option value="scripted">Scripted behaviour profile</option>
                <option value="live" disabled={!liveAvailable}>
                  Live LLM agent{liveAvailable ? "" : " (not configured)"}
                </option>
              </select>
            </label>
            {error && (
              <div className="rounded-md border border-hold/40 bg-hold/10 p-3 text-sm text-hold" role="alert">
                {error}
              </div>
            )}
            <div className="flex gap-2">
              <button type="submit" className="btn-rg primary" disabled={busy}>
                {busy ? "Scanning…" : "Scan and review"}
              </button>
              <button type="button" className="btn-rg" onClick={() => void loadRefs()} disabled={!location.trim()}>
                List refs
              </button>
            </div>
          </form>
          <div className="mt-5 border-t border-ink-700 pt-4 text-xs text-slate-500">
            Private GitHub repositories use the GITHUB_TOKEN environment variable on the server. Tokens are not stored.
            Components without a trusted record remain unverified.
          </div>
        </Panel>

        <div className="space-y-4">
          {scan ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm text-slate-300">
                  Discovered inventory for <span className="mono">{scan.location}</span>
                </div>
                <button type="button" className="btn-rg primary" onClick={() => navigate("/overview")}>
                  Open review
                </button>
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Side title="Base" side={scan.base} />
                <Side title="Head" side={scan.head} />
              </div>
              {scan.head.classified.length > 0 && (
                <Panel title="Discovered files at head" bodyClassName="overflow-x-auto">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>File</th>
                        <th>Kind</th>
                        <th>sha256</th>
                      </tr>
                    </thead>
                    <tbody>
                      {scan.head.classified
                        .filter((file) => file.kind !== "support")
                        .map((file) => (
                          <tr key={file.path}>
                            <td className="mono text-xs">{file.path}</td>
                            <td>{file.kind.replace("_", " ")}</td>
                            <td className="mono text-xs">{shortHash(file.sha256)}</td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </Panel>
              )}
            </>
          ) : (
            <Panel title="How discovery works">
              <ol className="space-y-3 text-sm text-slate-300">
                <li>1. Read the file tree at the base ref and the head ref without checking out or changing the repository.</li>
                <li>2. Use release manifests when the repository contains them. Otherwise classify model, dataset, prompt and MCP tool files.</li>
                <li>3. Hash every discovered artifact and compare it with trusted records and verification records.</li>
                <li>4. Compare MCP tool contracts between the two refs and run the predefined safety cases when provenance is verified.</li>
              </ol>
            </Panel>
          )}
          {repositoryReviews.length > 0 && (
            <Panel title="Repository reviews">
              <ul className="divide-y divide-ink-700 text-sm">
                {repositoryReviews.map((review) => (
                  <li key={review.review_id}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-3 py-2 text-left hover:text-white"
                      onClick={() => {
                        selectReview(review.review_id);
                        navigate(`/?review=${review.review_id}`);
                      }}
                    >
                      <span className="mono truncate text-xs">
                        {review.source?.location} · {review.source?.base_ref} → {review.source?.head_ref}
                      </span>
                      <Chip tone={review.decision === "pass" ? "pass" : review.decision === "hold" ? "hold" : "review"}>
                        {review.decision}
                        {review.decision === "hold" && " · release blocked"}
                      </Chip>
                    </button>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
