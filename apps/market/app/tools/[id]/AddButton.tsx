"use client";

import { type FormEvent, useEffect, useState } from "react";

const KEY = "thirdeye-address";

/** 3rdEye lives on the owner's own computer or server, so the store asks once where. */
export function AddButton({ repo, name }: { repo: string; name: string }) {
  const [home, setHome] = useState("");
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    try { setHome(localStorage.getItem(KEY) ?? ""); } catch { /* Private window: asked each time. */ }
  }, []);

  const go = (address: string) => window.open(`${address}/tools?add=${encodeURIComponent(repo)}`, "_blank", "noopener");

  function save(event: FormEvent) {
    event.preventDefault();
    const value = text.trim().replace(/\/+$/, "");
    const url = URL.parse(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (!url || !/^https?:$/.test(url.protocol)) return setProblem("That doesn't look like an address.");
    try { localStorage.setItem(KEY, url.origin); } catch { /* Fine. */ }
    setHome(url.origin);
    setAsking(false);
    go(url.origin);
  }

  if (asking) {
    return (
      <div className="add">
        <form onSubmit={save}>
          <input autoFocus required placeholder="Where you open 3rdEye, like localhost:4400" aria-label="Your 3rdEye address" value={text} onChange={(event) => { setText(event.target.value); setProblem(""); }} />
          <button type="submit" className="btn btn-primary">Open {name} in my 3rdEye</button>
        </form>
        <small>{problem || "Kept in this browser only. Nothing is added until you say yes in 3rdEye."}</small>
      </div>
    );
  }
  return (
    <div className="add">
      <button type="button" className="btn btn-primary" onClick={() => (home ? go(home) : setAsking(true))}>Add to my 3rdEye</button>
      {home && <small>Opens {home.replace(/^https?:\/\//, "")}. <button type="button" onClick={() => { setText(home); setAsking(true); }} style={{ border: 0, background: "none", color: "var(--accent)", cursor: "pointer" }}>Change</button></small>}
    </div>
  );
}
