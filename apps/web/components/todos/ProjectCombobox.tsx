"use client";

import { type KeyboardEvent, useId, useState } from "react";

/** Pick an existing project or type a new one. */
export function ProjectCombobox({
  value,
  projects,
  onChange,
  onCommit,
}: {
  value: string;
  projects: string[];
  onChange: (value: string) => void;
  onCommit: (value: string) => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);

  // Until the user types, show every project so switching is one tap.
  const needle = typed ? value.trim().toLowerCase() : "";
  const options = projects.filter((p) => p.toLowerCase().includes(needle));
  const expanded = open && options.length > 0;

  function choose(project: string) {
    onChange(project);
    onCommit(project);
    setOpen(false);
    setActive(-1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      if (!options.length) return;
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((i) => (i < 0 && step < 0 ? options.length - 1 : (i + step + options.length) % options.length));
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(expanded && options[active] !== undefined ? options[active] : value);
    } else if (event.key === "Escape" && expanded) {
      // Close the list only, not the whole sheet.
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    }
  }

  return (
    <div className="relative">
      <input
        className="field"
        role="combobox"
        aria-label="Project"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={expanded && active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        placeholder="No project"
        maxLength={120}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
          setTyped(true);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => {
          setOpen(true);
          setTyped(false);
        }}
        onClick={() => setOpen(true)}
        onBlur={() => {
          setOpen(false);
          onCommit(value);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id={listId} role="listbox" aria-label="Projects" hidden={!expanded} className="card absolute inset-x-0 top-full z-10 mt-1 max-h-52 overflow-y-auto p-1 shadow-lg">
        {options.map((project, i) => (
          <li
            key={project}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={project === value}
            // Keeps focus in the input, so blur does not close the list before the tap lands.
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => choose(project)}
            className={`flex min-h-11 cursor-pointer items-center rounded-lg px-3 break-all ${
              i === active ? "bg-surface-2" : ""
            } ${project === value ? "font-semibold text-accent" : ""}`}
          >
            {project}
          </li>
        ))}
      </ul>
    </div>
  );
}
