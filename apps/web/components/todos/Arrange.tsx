"use client";

import type { ReactNode } from "react";
import type { StatusFilter } from "@/lib/todos";
import { CheckIcon, MoreIcon } from "../icons";
import { Menu, MenuItem } from "../Menu";
import { GROUPS, type Group, type Organisation, SORTS, type Sort } from "./organise";

const ORDER: Record<Sort, [string, string]> = {
  smart: ["Most important first", "Least important first"],
  due: ["Earliest first", "Latest first"],
  priority: ["Highest first", "Lowest first"],
  newest: ["Newest first", "Oldest first"],
  name: ["A to Z", "Z to A"],
};
const SHOW: Record<StatusFilter, string> = { open: "Open", done: "Done", all: "Open and done" };

function Choice({ label, value, children }: { label: string; value: string; children: (close: () => void) => ReactNode }) {
  return (
    <Menu
      label={label}
      align="start"
      width="w-60"
      triggerClass="arrange"
      trigger={
        <>
          <span className="text-muted">{label}</span>
          <span className="truncate">{value}</span>
          <MoreIcon width={14} height={14} strokeWidth={2.4} className="shrink-0 text-muted" />
        </>
      }
    >
      {children}
    </Menu>
  );
}

/** Group, sort and filter, each one tap away, the way a file window does it. */
export function Arrange({
  options,
  onArrange,
  projects,
  project,
  onProject,
  status,
  onStatus,
  onSelect,
}: {
  options: Organisation;
  onArrange: (next: Organisation) => void;
  projects: string[];
  /** null = all. */
  project: string | null;
  onProject: (project: string | null) => void;
  /** null = the board shows every status already. */
  status: StatusFilter | null;
  onStatus: (status: StatusFilter) => void;
  /** Phones: everything behind one button, with Select at the end. */
  onSelect?: () => void;
}) {
  const pick = (close: () => void, run: () => void) => () => {
    close();
    run();
  };
  const row = (close: () => void, key: string, label: string, on: boolean, run: () => void) => (
    <MenuItem key={key} active={on} onClick={pick(close, run)}>
      <span className="flex-1 truncate">{label}</span>
      {on && <CheckIcon width={16} height={16} strokeWidth={2.6} />}
    </MenuItem>
  );
  if (onSelect) {
    const head = (text: string) => <p className="px-3 pt-2.5 pb-1 text-xs font-medium text-muted">{text}</p>;
    return (
      <Menu label="Arrange" align="end" width="w-72" triggerClass="arrange" trigger={<><span>Arrange</span><MoreIcon width={14} height={14} strokeWidth={2.4} className="shrink-0 text-muted" /></>}>
        {(close) => (
          <>
            {head("Group")}
            {Object.entries(GROUPS).map(([id, label]) => row(close, id, label, options.group === id, () => onArrange({ ...options, group: id as Group })))}
            {head("Sort")}
            {Object.entries(SORTS).map(([id, label]) => row(close, "s" + id, label, options.sort === id, () => onArrange({ ...options, sort: id as Sort, reverse: false })))}
            {status && head("Show")}
            {status && Object.entries(SHOW).map(([id, label]) => row(close, "f" + id, label, status === id, () => onStatus(id as StatusFilter)))}
            {projects.length > 0 && head("Project")}
            {projects.length > 0 && row(close, "*", "All projects", project === null, () => onProject(null))}
            {projects.map((name) => row(close, "p" + name, name, project === name, () => onProject(name)))}
            <hr className="my-1.5 border-line" />
            <MenuItem onClick={pick(close, onSelect)}>Select several</MenuItem>
          </>
        )}
      </Menu>
    );
  }
  return (
    <>
      <Choice label="Group" value={GROUPS[options.group]}>
        {(close) => Object.entries(GROUPS).map(([id, label]) => row(close, id, label, options.group === id, () => onArrange({ ...options, group: id as Group })))}
      </Choice>
      <Choice label="Sort" value={SORTS[options.sort]}>
        {(close) => (
          <>
            {Object.entries(SORTS).map(([id, label]) => row(close, id, label, options.sort === id, () => onArrange({ ...options, sort: id as Sort, reverse: false })))}
            <hr className="my-1.5 border-line" />
            {ORDER[options.sort].map((label, i) => row(close, label, label, options.reverse === (i === 1), () => onArrange({ ...options, reverse: i === 1 })))}
          </>
        )}
      </Choice>
      <Choice label="Show" value={[project === null ? "" : project || "No project", status ? SHOW[status] : ""].filter(Boolean).join(", ") || "Everything"}>
        {(close) => (
          <>
            {status && Object.entries(SHOW).map(([id, label]) => row(close, id, label, status === id, () => onStatus(id as StatusFilter)))}
            {status && <hr className="my-1.5 border-line" />}
            {row(close, "*", "All projects", project === null, () => onProject(null))}
            {projects.map((name) => row(close, name, name, project === name, () => onProject(name)))}
            {row(close, "", "No project", project === "", () => onProject(""))}
          </>
        )}
      </Choice>
    </>
  );
}
