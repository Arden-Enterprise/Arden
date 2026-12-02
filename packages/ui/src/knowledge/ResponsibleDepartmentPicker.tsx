import { useId } from "react";

type Department = { id: string; name: string };

/**
 * Decision 0041: Root has no department, so a Root draft names its responsible department explicitly (RW-AC6).
 * Without any department the organization cannot take a document yet (G5).
 */
export function ResponsibleDepartmentPicker({ departments, value, memberCounts, onChange, onOpenAdministration,
  disabled = false }: {
  departments: readonly Department[];
  value: string | null;
  memberCounts?: Readonly<Record<string, number>>;
  onChange: (departmentId: string) => void;
  onOpenAdministration: () => void;
  disabled?: boolean;
}) {
  const hintId = useId();
  if (departments.length === 0) return <div className="responsible-department is-empty">
    <p>This organization has no departments yet. A document needs a responsible department.</p>
    <button type="button" className="secondary-button" onClick={onOpenAdministration}>Go to Administration</button>
  </div>;
  const count = (id: string) => {
    const members = memberCounts?.[id];
    return members === undefined ? "" : ` · ${members} ${members === 1 ? "member" : "members"}`;
  };
  return <div className="responsible-department">
    <label className="island-field">Responsible department *
      <select value={value ?? ""} disabled={disabled} aria-describedby={hintId}
        onChange={(event) => { if (event.target.value) onChange(event.target.value); }}>
        <option value="">Choose a department</option>
        {departments.map((department) => <option key={department.id} value={department.id}>
          {department.name}{count(department.id)}</option>)}
      </select>
    </label>
    <p id={hintId} className="island-field-hint">Root has no department of its own. The department you choose owns this
      document, and its reviewers decide it.</p>
    <p className="responsible-department-notice">You can decide your own submission under Reviews, or a reviewer with a
      matching grant decides it.</p>
  </div>;
}
