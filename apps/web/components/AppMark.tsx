import { brandOf, logoOf } from "@/lib/logo";

/** Any app as a small icon: its logo on its own colour, or its first letter when we have no logo. */
export function AppMark({ name, color, size = 40 }: { name: string; color?: string; size?: number }) {
  const logo = logoOf(brandOf(name));
  const tint = color || logo.color;
  const mask = logo.src && `url(${logo.src}) center/contain no-repeat`;
  return (
    <span
      aria-hidden="true"
      className="grid shrink-0 place-items-center rounded-[28%] text-white"
      style={{
        width: `${size / 16}rem`,
        height: `${size / 16}rem`,
        background: `linear-gradient(160deg, color-mix(in oklab, ${tint}, white 14%), ${tint})`,
        boxShadow: "inset 0 1px 0 rgb(255 255 255 / 0.28), var(--shadow)",
      }}
    >
      {mask ? (
        <span className="block size-[54%] bg-current" style={{ mask, WebkitMask: mask }} />
      ) : (
        <span className="font-semibold" style={{ fontSize: `${(size * 0.42) / 16}rem` }}>
          {logo.name.trim().slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}
