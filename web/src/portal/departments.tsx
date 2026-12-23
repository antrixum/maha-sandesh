import { useEffect, useState } from "react";
import { DEPARTMENTS } from "../data/reference";
import { request } from "../lib/api";
import type { PortalUser } from "./types";

/** Organisations whose own documents Ask reads, with their departments (GET /api/chat/departments). */
export interface CityDepartment { id: string; name: string; name_mr: string | null }
export interface Organisation { id: string; name: string; name_mr: string | null; departments: CityDepartment[] }

let loaded: Promise<Organisation[]> | null = null; // once per visit: the list hardly ever changes

/** null while loading; [] if it could not be loaded, and the page does without it. */
export function useOrganisations(): Organisation[] | null {
  const [orgs, setOrgs] = useState<Organisation[] | null>(null);
  useEffect(() => {
    let stale = false;
    loaded ??= request<{ organisations: Organisation[] }>("/api/chat/departments").then((d) => d.organisations);
    loaded.then((o) => { if (!stale) setOrgs(o); }, () => { loaded = null; if (!stale) setOrgs([]); });
    return () => { stale = true; };
  }, []);
  return orgs;
}

/** "Water Supply Department" for a scope or workplace id, or null if it is not known. */
export function unitName(id: string | null | undefined, orgs: Organisation[] | null, lang: "en" | "mr" = "en"): string | null {
  if (!id) return null;
  if (id === "public/citizen") return "Not in government";
  if (id.startsWith("state/")) return DEPARTMENTS.find((d) => d.code === Number(id.slice(6)))?.name ?? null;
  const org = orgs?.find((o) => o.id === id.split("/")[0]);
  const found = org?.id === id ? org : org?.departments.find((d) => d.id === id);
  return found ? (lang === "mr" && found.name_mr) || found.name : null;
}

/** What may be saved about where someone works. */
export type Work = Pick<PortalUser, "work_unit" | "personal_answers">;

/** "Which department or office do you work in?", optional. */
export function WorkSelect({ id, value, onChange, disabled, describedBy }: {
  id: string; value: string | null; onChange: (unit: string | null) => void; disabled?: boolean; describedBy?: string;
}) {
  const orgs = useOrganisations();
  return (
    <select id={id} className="input" value={value ?? ""} disabled={disabled} aria-describedby={describedBy} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Prefer not to say</option>
      <option value="public/citizen">I do not work in government</option>
      {(orgs ?? []).map((o) => (
        <optgroup key={o.id} label={o.name}>
          {o.departments.map((d) => <option key={d.id} value={d.id}>{d.name}{d.name_mr ? ` (${d.name_mr})` : ""}</option>)}
        </optgroup>
      ))}
      <optgroup label="Government of Maharashtra">
        {[...DEPARTMENTS].sort((a, b) => a.name.localeCompare(b.name)).map((d) => <option key={d.code} value={`state/${d.code}`}>{d.name}</option>)}
      </optgroup>
    </select>
  );
}
