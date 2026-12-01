import { useEffect, useMemo, useRef, useState } from "react";
import { DocumentRegister, readersLabel } from "../knowledge/KnowledgeLibraryBrowse";
import { listPublishedKnowledge, type PublishedKnowledge, type RootOrganization } from "../shared/api-client";
import type { Platform } from "../shared/types";
import { RootDocumentReader } from "./RootDocumentReader";

type ReaderMode = "" | "ORGANIZATION" | "DEPARTMENT" | "SELECTED_MEMBERS";
type Props = { platform: Platform; organization: RootOrganization };

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
}

/** RW-AC3: every current publication of the organization, with the B4 notice before Root opens one. */
export function RootLibraryPage({ platform, organization }: Props) {
  const [items, setItems] = useState<PublishedKnowledge[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [department, setDepartment] = useState("");
  const [readers, setReaders] = useState<ReaderMode>("");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let current = true;
    setFailed(false);
    // No reader scope: Root reads every current publication (decision 0041).
    listPublishedKnowledge(platform, organization.id)
      .then((result) => { if (current) setItems(result); })
      .catch(() => { if (current) { setItems(null); setFailed(true); } });
    return () => { current = false; };
  }, [platform, organization.id, attempt]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      event.preventDefault();
      search.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const departments = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const item of items ?? []) {
      const entry = counts.get(item.responsibleDepartmentId)
        ?? { name: item.responsibleDepartmentName?.trim() || "Unknown department", count: 0 };
      entry.count += 1;
      counts.set(item.responsibleDepartmentId, entry);
    }
    return [...counts.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name));
  }, [items]);
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (items ?? []).filter((item) => (!department || item.responsibleDepartmentId === department)
      && (!readers || item.targetReaders?.mode === readers)
      && (!needle || [item.title, item.authorName, item.responsibleDepartmentName]
        .some((value) => value?.toLowerCase().includes(needle))));
  }, [items, department, readers, query]);
  const selected = visible.find((item) => item.id === selectedId) ?? null;

  if (failed) return <div role="alert" className="system-console-error">Couldn’t load the Library.
    <button type="button" className="system-console-link" onClick={() => setAttempt((value) => value + 1)}>Try again</button></div>;
  if (!items) return <p role="status" className="system-console-loading">Loading the Library…</p>;
  if (openId) return <RootDocumentReader platform={platform} organization={organization} publicationId={openId}
    onBack={() => { setSelectedId(openId); setOpenId(null); }} />;

  return <section className="root-library" aria-label="Library">
    <p className="root-lead">All {items.length} current publications in {organization.name}. Browsing the list is audited;
      authors are not notified.</p>
    <div className="root-library-tools">
      <input ref={search} type="search" aria-label="Search the Library" placeholder="Search titles, departments, authors…"
        value={query} onChange={(event) => setQuery(event.target.value)} />
      <label>Readers<select value={readers} onChange={(event) => setReaders(event.target.value as ReaderMode)}>
        <option value="">Any readers</option><option value="ORGANIZATION">Whole organization</option>
        <option value="DEPARTMENT">Department readers</option><option value="SELECTED_MEMBERS">Selected readers</option>
      </select></label>
    </div>
    <div className="root-filter-chips" aria-label="Filter by department">
      <button type="button" aria-pressed={department === ""} className={department === "" ? "is-active" : ""}
        onClick={() => setDepartment("")}>All departments <span>{items.length}</span></button>
      {departments.map(([id, entry]) => <button type="button" key={id} aria-pressed={department === id}
        className={department === id ? "is-active" : ""} onClick={() => setDepartment(id)}>
        {entry.name} <span>{entry.count}</span></button>)}
    </div>
    {items.length === 0 ? <p className="system-console-empty">No current publications in {organization.name} yet.</p>
      : <div className={`root-library-split${selected ? " has-island" : ""}`}>
        {visible.length === 0 ? <p className="system-console-empty">No publications match these filters.</p>
          : <DocumentRegister items={visible} onOpen={setSelectedId} showReaders label="Library"
            resetKey={`${department}|${readers}|${query}`} />}
        {selected && <DocumentIsland item={selected} onOpen={() => setOpenId(selected.id)} />}
      </div>}
  </section>;
}

function DocumentIsland({ item, onOpen }: { item: PublishedKnowledge; onOpen: () => void }) {
  const mode = item.targetReaders?.mode;
  const author = item.authorName?.trim() || "The author";
  return <aside className="root-document-island" aria-label={item.title}>
    <p className="root-eyebrow">{item.responsibleDepartmentName ?? "Unknown department"}</p>
    <h2>{item.title}</h2>
    <dl className="root-facts">
      <div><dt>Author</dt><dd>{item.authorName || "—"}</dd></div>
      <div><dt>Readers</dt><dd>{readersLabel(mode)}</dd></div>
      <div><dt>Root access</dt><dd>{mode === "ORGANIZATION" ? "Everyone in the organization can read it."
        : "Outside the chosen readers. Root reads every publication."}</dd></div>
    </dl>
    <p className="root-notice-info"><strong>{author} will be told you opened this.</strong> Opening the full text, or an
      earlier version, sends another author one notice per document per UTC day, and the open is audited. Your own
      documents send no notice.</p>
    <button type="button" className="root-primary" onClick={onOpen}>Open document</button>
  </aside>;
}
