export function rupees(paise: number | null | undefined, opts: { decimals?: boolean } = {}) {
  const v = (paise ?? 0) / 100;
  const hasFraction = Math.round(v * 100) % 100 !== 0;
  return (
    "₹" +
    v.toLocaleString("en-IN", {
      minimumFractionDigits: opts.decimals || hasFraction ? 2 : 0,
      maximumFractionDigits: 2,
    })
  );
}

const IST = "Asia/Kolkata";

export function fmtDate(iso: string | null | undefined, opts: Intl.DateTimeFormatOptions = {}) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST, ...opts });
}

export function fmtTime(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: IST });
}

export function fmtDateTime(iso: string | null | undefined) {
  if (!iso) return "—";
  return `${fmtDate(iso, { year: undefined })}, ${fmtTime(iso)}`;
}

export function relative(iso: string | null | undefined) {
  if (!iso) return "never";
  const diff = Date.now() - new Date(iso).getTime();
  const min = Math.round(diff / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const d = Math.round(hr / 24);
  if (d === 1) return "yesterday";
  if (d < 30) return `${d} days ago`;
  return fmtDate(iso);
}

export function todayIST() {
  return new Date().toLocaleDateString("en-CA", { timeZone: IST });
}

export function addDays(isoDate: string, days: number) {
  const d = new Date(isoDate + "T00:00:00");
  d.setDate(d.getDate() + days);
  return d.toLocaleDateString("en-CA");
}

/** ISO (UTC) → value for <input type="datetime-local"> in IST. */
export function toLocalInput(iso: string | null | undefined) {
  if (!iso) return "";
  const d = new Date(iso);
  const ist = new Date(d.getTime() + 330 * 60000);
  return ist.toISOString().slice(0, 16);
}

export function greeting() {
  const h = Number(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false, timeZone: IST }));
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

/** 9876543210 → "98765 43210" */
export function fmtPhone(p: string | null | undefined) {
  return p && /^\d{10}$/.test(p) ? `${p.slice(0, 5)} ${p.slice(5)}` : p ?? "";
}

export function maskPhone(p: string) {
  return p.length >= 10 ? `${p.slice(0, 2)}XXXXXX${p.slice(-2)}` : p;
}

export function initials(name: string) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join("");
}

export function uid() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
