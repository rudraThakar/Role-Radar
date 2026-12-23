import { useEffect, useState } from "react";

import { listPublicNiches, searchPublicJobs, type Job, type NicheSummary } from "./api.js";

// Public, no-login board: /boards or /boards/web3. Anyone can browse a niche.
export function NicheBoard(): JSX.Element {
  const initialNiche = decodeURIComponent(window.location.pathname.split("/")[2] ?? "").toUpperCase();
  const [niches, setNiches] = useState<NicheSummary[]>([]);
  const [niche, setNiche] = useState(initialNiche);
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [total, setTotal] = useState(0);
  const [nextOffset, setNextOffset] = useState<number | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listPublicNiches().then(setNiches).catch(() => undefined);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setIsLoading(true);
    setError(null);
    searchPublicJobs({ niche, q: submittedQuery })
      .then((result) => {
        if (cancelled) return;
        setJobs(result.data);
        setTotal(result.page.total);
        setNextOffset(result.page.nextOffset);
      })
      .catch((caught: unknown) => !cancelled && setError(caught instanceof Error ? caught.message : "Could not load jobs"))
      .finally(() => !cancelled && setIsLoading(false));
    window.history.replaceState(null, "", niche === "" ? "/boards" : `/boards/${niche.toLowerCase()}`);
    return () => {
      cancelled = true;
    };
  }, [niche, submittedQuery]);

  async function loadMore(): Promise<void> {
    if (nextOffset === null) return;
    try {
      const result = await searchPublicJobs({ niche, q: submittedQuery, offset: nextOffset });
      setJobs((current) => [...current, ...result.data]);
      setNextOffset(result.page.nextOffset);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load more jobs");
    }
  }

  return (
    <main className="auth-page">
      <nav className="auth-nav" aria-label="RoleRadar">
        <div className="brand-lockup">
          <strong>RoleRadar</strong>
        </div>
        <span>
          <a href="/">Sign in for jobs matched to your profile</a>
        </span>
      </nav>

      <section style={{ maxWidth: 920, margin: "0 auto", padding: "24px 16px" }}>
        <h1>{niche === "" ? "All niche boards" : niches.find((item) => item.niche === niche)?.label ?? niche}</h1>
        <label className="board-niche">
          Niche
          <select value={niche} onChange={(event) => setNiche(event.target.value)}>
            <option value="">All niches</option>
            {[...new Set(niches.map((item) => item.group))].map((group) => (
              <optgroup key={group} label={group}>
                {niches
                  .filter((item) => item.group === group && (item.count > 0 || item.niche === niche))
                  .map((item) => (
                    <option key={item.niche} value={item.niche}>
                      {item.label} ({item.count})
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            setSubmittedQuery(query.trim());
          }}
          style={{ display: "flex", gap: 8, margin: "16px 0" }}
        >
          <input
            aria-label="Search role, company or city"
            placeholder="Role, company or city, e.g. verification bengaluru"
            style={{ flex: 1 }}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <button className="secondary-button" type="submit">
            Search
          </button>
        </form>

        {error !== null && <p role="alert">{error}</p>}
        {isLoading ? <p>Loading…</p> : <p>{total} open jobs</p>}
        {jobs.map((job) => (
          <article key={job.id} style={{ borderBottom: "1px solid var(--line)", padding: "12px 0" }}>
            <h3 style={{ margin: 0 }}>
              <a href={job.applyUrl} rel="noopener noreferrer nofollow" target="_blank">
                {job.title}
              </a>
            </h3>
            <p style={{ margin: "4px 0", color: "var(--muted)" }}>
              {job.companyName} · {job.locations.join(", ") || "Location not stated"}
              {job.workMode === "UNKNOWN" ? "" : ` · ${job.workMode.toLowerCase()}`}
            </p>
            <p style={{ margin: 0 }}>{(job.niches ?? []).map((tag) => niches.find((item) => item.niche === tag)?.label ?? tag).join(" · ")}</p>
          </article>
        ))}
        <p style={{ color: "var(--muted)", fontSize: 12 }}>
          Some listings are provided by <a href="https://www.adzuna.com" rel="noopener noreferrer" target="_blank">Jobs by Adzuna</a>.
        </p>
        {nextOffset !== null && (
          <button className="secondary-button" onClick={() => void loadMore()} type="button">
            Load more
          </button>
        )}
      </section>
    </main>
  );
}
