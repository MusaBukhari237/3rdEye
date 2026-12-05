import type { Thumb as ThumbData } from "@thirdeye/contract/live";
import type { CSSProperties, ReactNode } from "react";
import { ART_TINT } from "@/lib/cover";
import { type LogoInfo, logoOf } from "@/lib/logo";
import { NoteIcon } from "./icons";

/**
 * The one place that draws a to-do's picture. It fills its parent at any shape: pictures are cropped around their
 * subject, drawn ones are laid out with container units. Nothing is ever stretched.
 *
 * `clear` says where the card's own words are, so the subject moves out of their way: "bottom", or "auto" for the bottom
 * of tall cards and the left of wide ones (the words then take at most 58% of the width).
 */
export function Thumb({ thumb, clear = "none", className = "" }: { thumb: ThumbData; clear?: "none" | "bottom" | "auto"; className?: string }) {
  return (
    <span aria-hidden="true" data-clear={clear} className={`thumb ${className}`} style={tintStyle(tintOf(thumb))}>
      {clear === "auto" && <span className="thumb-wide" />}
      <span className="thumb-box">{draw(thumb)}</span>
    </span>
  );
}

/** Greens lean to teal, everything else the other way round the wheel: that is where each colour glows instead of going muddy. */
function turnOf(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
  return g > r * 1.05 && g >= b * 0.95 ? 30 : -30;
}

/** Colour variables for a picture card: `--a`, and which way its light turns. */
export const tintStyle = (hex: string) => ({ "--a": hex, "--turn": turnOf(hex) }) as CSSProperties;

const CHAT_TINT = { whatsapp: "#12a862", email: "#2a6ef5", slack: "#8a2a8f", sms: "#22a447", telegram: "#1f8fe0", instagram: "#d42a7d", ai: "#6a49f2" } as const;

export function tintOf(thumb: ThumbData): string {
  switch (thumb.kind) {
    case "art":
      return ART_TINT[thumb.name as keyof typeof ART_TINT] ?? "#2453d6";
    case "logos":
      return logoOf(thumb.to ?? thumb.from).color;
    case "message":
      return CHAT_TINT[thumb.app];
    case "image":
      return thumb.tint ?? "#28408f";
    case "note":
      return thumb.tint ?? "#e08a1a";
    case "chart":
      return thumb.tint ?? "#1f55f0";
    case "big":
      return thumb.tint ?? "#7a3ff2";
  }
}

const picture = (src: string, focus: [number, number] = [0.5, 0.5]) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img src={src} alt="" loading="lazy" draggable={false} style={{ objectPosition: `${focus[0] * 100}% ${focus[1] * 100}%` }} />
);

function draw(thumb: ThumbData): ReactNode {
  switch (thumb.kind) {
    case "art":
      return picture(`/art/${thumb.name}.webp`);
    case "image":
      return picture(thumb.url.startsWith("/files/") ? `/api/proxy${thumb.url}` : thumb.url, thumb.focus);
    case "logos":
      return (
        <span className="thumb-stage">
          <span className="flex items-center" style={{ gap: "6cqmin" }}>
            <Logo name={thumb.from} />
            {thumb.to && (
              <>
                <svg viewBox="0 0 24 12" style={{ width: "18cqmin" }} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M1.500 6h20M17 1.500 21.500 6 17 10.500" />
                </svg>
                <Logo name={thumb.to} />
              </>
            )}
          </span>
        </span>
      );
    case "message":
      return <Message {...thumb} />;
    case "note":
      return (
        <span className="thumb-stage">
          <span className="thumb-paper">
            <span className="flex items-center font-semibold" style={{ gap: "3cqmin", fontSize: "8.5cqmin" }}>
              <NoteIcon style={{ width: "9cqmin", height: "9cqmin" }} className="shrink-0 opacity-50" />
              <span className="truncate">{thumb.title}</span>
            </span>
            {(thumb.lines.length ? thumb.lines : ["", "", ""]).slice(0, 5).map((line, i) =>
              line ? (
                <span key={i} className="block truncate opacity-70" style={{ fontSize: "6cqmin" }}>
                  {line}
                </span>
              ) : (
                <span key={i} className="block rounded-full bg-black/12" style={{ height: "3cqmin", width: `${88 - i * 14}%` }} />
              ),
            )}
          </span>
        </span>
      );
    case "chart":
      return (
        <span className="thumb-stage">
          <Chart {...thumb} />
        </span>
      );
    case "big":
      return (
        <span className="thumb-stage">
          <span className="text-center">
            <span className="thumb-big num block leading-none font-semibold" style={{ fontSize: `${Math.min(38, 118 / Math.max(3, thumb.text.length))}cqmin` }}>
              {thumb.text}
            </span>
            {thumb.label && (
              <span className="block opacity-85" style={{ fontSize: "7.5cqmin", marginTop: "3cqmin" }}>
                {thumb.label}
              </span>
            )}
          </span>
        </span>
      );
  }
}

function Logo({ name }: { name: string }) {
  const logo = logoOf(name);
  return (
    <span className="thumb-logo" style={{ color: logo.color }}>
      {logo.src ? (
        <Glyph logo={logo} size="56%" />
      ) : (
        <span className="font-semibold" style={{ fontSize: "19cqmin" }}>
          {logo.name[0]?.toUpperCase()}
        </span>
      )}
    </span>
  );
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? "")
    .join("")
    .toUpperCase() || "?";

const APP_LOGO = { whatsapp: "whatsapp", email: "gmail", slack: "slack", sms: "messenger", telegram: "telegram", instagram: "instagram", ai: "claude" } as const;

/** The message on a piece of the app it came from: you recognise it before you read it. */
function Message({ app, from, text, avatar, at }: Extract<ThumbData, { kind: "message" }>) {
  const logo = logoOf(app === "ai" && logoOf(from).src ? from : APP_LOGO[app]);
  return (
    <span className="thumb-stage">
      <span className="thumb-chat" data-app={app}>
        <span className="thumb-chat-top">
          <span className="thumb-face">
            {avatar ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/proxy${avatar}`} alt="" className="size-full object-cover" />
            ) : (
              initials(from)
            )}
          </span>
          <span className="min-w-0 flex-1 truncate font-semibold">{from}</span>
          <Glyph logo={logo} size="8cqmin" />
        </span>
        <span className="thumb-chat-body">
          <span className="thumb-bubble">
            <span className="line-clamp-3">{text}</span>
            {at && <span className="thumb-time">{at}</span>}
          </span>
        </span>
      </span>
      <span className="thumb-mini">
        <Glyph logo={logo} size="52cqmin" />
      </span>
    </span>
  );
}

function Glyph({ logo, size }: { logo: LogoInfo; size: string }) {
  if (!logo.src) return <span className="font-semibold">{logo.name[0]}</span>;
  const mask = `url(${logo.src}) center/contain no-repeat`;
  return <span className="thumb-glyph" style={{ width: size, height: size, color: logo.color, mask, WebkitMask: mask }} />;
}

function Chart({ chart, values, big, label }: Extract<ThumbData, { kind: "chart" }>) {
  const max = Math.max(...values, 1);
  const last = values.at(-1) ?? 0;
  const share = Math.min(1, Math.max(0, last / (chart === "ring" && values.length > 1 ? values.reduce((a, b) => a + b, 0) : 100)));
  const points = values.map((v, i) => [values.length === 1 ? 50 : (i / (values.length - 1)) * 100, 46 - (v / max) * 40] as const);
  return (
    <span className="flex flex-col items-center" style={{ width: "74cqmin", gap: "4cqmin" }}>
      {chart === "ring" ? (
        <svg viewBox="0 0 100 100" style={{ width: "52cqmin" }} fill="none" strokeWidth="12" strokeLinecap="round">
          <circle cx="50" cy="50" r="42" stroke="currentColor" opacity="0.22" />
          <circle cx="50" cy="50" r="42" stroke="var(--lime)" pathLength={100} strokeDasharray={`${share * 100} 100`} transform="rotate(-90 50 50)" />
          <text x="50" y="50" fill="currentColor" stroke="none" textAnchor="middle" dominantBaseline="central" fontSize="22" fontWeight="600">
            {big ?? `${Math.round(share * 100)}%`}
          </text>
        </svg>
      ) : (
        <>
          {big && (
            <span className="num leading-none font-semibold" style={{ fontSize: "19cqmin" }}>
              {big}
            </span>
          )}
          {chart === "bars" ? (
            <span className="flex w-full items-end" style={{ height: "30cqmin", gap: "2cqmin" }}>
              {values.map((v, i) => (
                <span
                  key={i}
                  className={`flex-1 rounded-full ${i === values.length - 1 ? "bg-lime" : "bg-white/45"}`}
                  style={{ height: `${Math.max(10, (v / max) * 100)}%` }}
                />
              ))}
            </span>
          ) : (
            <svg viewBox="-3 0 106 52" className="w-full overflow-visible" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
              <polyline points={points.map((p) => p.join(",")).join(" ")} stroke="currentColor" />
              <circle cx={points.at(-1)![0]} cy={points.at(-1)![1]} r="5" fill="var(--lime)" stroke="none" />
            </svg>
          )}
        </>
      )}
      {label && (
        <span className="max-w-full truncate opacity-85" style={{ fontSize: "7cqmin" }}>
          {label}
        </span>
      )}
    </span>
  );
}
