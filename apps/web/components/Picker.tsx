"use client";

import { useMemo, useState } from "react";
import { CheckIcon, ChevronIcon, SearchIcon } from "./icons";
import { Menu, MenuItem } from "./Menu";

export interface PickerOption {
  value: string;
  label: string;
}

/** Our own dropdown: looks like the rest of 3rdEye, with a search box once the list is long. */
export function Picker({
  label,
  value,
  options,
  onChange,
  className = "",
  align = "end",
}: {
  /** Read out and shown as the tooltip. */
  label: string;
  value: string;
  options: PickerOption[];
  onChange: (value: string) => void;
  className?: string;
  align?: "start" | "end";
}) {
  const [query, setQuery] = useState("");
  const current = options.find((option) => option.value === value);
  const long = options.length > 12;
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return words ? options.filter((option) => option.label.toLowerCase().includes(words)) : options;
  }, [options, query]);
  return (
    <Menu
      label={label}
      align={align}
      width="w-72"
      triggerClass={`field picker ${className}`}
      trigger={
        <>
          <span className="min-w-0 flex-1 truncate text-left">{current?.label ?? value}</span>
          <ChevronIcon width={15} height={15} className="shrink-0 rotate-90 text-muted" />
        </>
      }
    >
      {(close) => (
        <>
          {long && (
            <label className="picker-search">
              <SearchIcon width={16} height={16} className="shrink-0 text-muted" />
              <input placeholder="Find" aria-label={`Find in ${label}`} value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
          )}
          {shown.slice(0, 200).map((option) => (
            <MenuItem
              key={option.value}
              active={option.value === value}
              onClick={() => {
                close();
                setQuery("");
                if (option.value !== value) onChange(option.value);
              }}
            >
              <span className="flex-1 truncate">{option.label}</span>
              {option.value === value && <CheckIcon width={16} height={16} strokeWidth={2.6} />}
            </MenuItem>
          ))}
          {!shown.length && <p className="px-3 py-2 text-sm text-muted">Nothing like that.</p>}
        </>
      )}
    </Menu>
  );
}
