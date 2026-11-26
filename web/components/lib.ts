export type Obj = Record<string, any>;
export const weekdays = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];
export async function api(
  path: string,
  method = "GET",
  body?: unknown,
  token?: string,
) {
  const upload = typeof FormData !== "undefined" && body instanceof FormData;
  const response = await fetch("/api" + path, {
    method,
    cache: "no-store",
    credentials: "same-origin",
    headers: {
      ...(!upload && body !== undefined
        ? { "Content-Type": "application/json" }
        : {}),
      ...(token ? { "X-Booking-Access": token } : {}),
    },
    body:
      body === undefined
        ? undefined
        : upload
          ? (body as FormData)
          : JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const d = data.detail;
    throw Object.assign(
      new Error(
        typeof d === "string"
          ? d
          : Array.isArray(d)
            ? d
                .map((x: Obj) => x.loc?.slice(1).join(".") + " " + x.msg)
                .join("; ")
            : d?.message || "The request could not be completed.",
      ),
      { status: response.status },
    );
  }
  return data;
}
export function money(price: number, currency: string) {
  return new Intl.NumberFormat("en-PK", {
    style: "currency",
    currency,
    maximumFractionDigits: 3,
  }).format(price);
}
export function dayIn(zone: string, when = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(when);
}
export function localTime(iso: string, zone: string) {
  return new Date(iso).toLocaleTimeString("en-PK", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
  });
}
export const id = () => crypto.randomUUID();
