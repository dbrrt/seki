// Every pattern here is linear in the length of the input.
import type { Message } from "./core.ts";
import { format, StringSchema } from "./string.ts";

// Available in every current runtime, but not part of the ES library types.
declare const URL: new (url: string) => unknown;
declare const atob: (data: string) => string;

const make = (name: string, test: (value: string) => boolean, message?: Message): StringSchema =>
  new StringSchema({}, [format(name, test, message)]);

const EMAIL = /^[A-Za-z0-9_'+-]+(?:\.[A-Za-z0-9_'+-]+)*@(?:[A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/;
const UUID =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|0{8}-0{4}-0{4}-0{4}-0{12}|f{8}-f{4}-f{4}-f{4}-f{12})$/i;
const ULID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i;
const NANOID = /^[A-Za-z0-9_-]{21}$/;
const IPV4 = /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?!$)|$)){4}$/;
const HEX = /^[0-9a-f]*$/i;
const E164 = /^\+[1-9]\d{6,14}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const BASE64URL = /^[A-Za-z0-9_-]*$/;
const DATE = /^(\d{4})-(\d\d)-(\d\d)$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/;
const OFFSET = /[+-](?:[01]\d|2[0-3]):[0-5]\d$/;
const DURATION = /^P(?:\d+W|(?=\d|T\d)(?:\d+Y)?(?:\d+M)?(?:\d+D)?(?:T(?=\d)(?:\d+H)?(?:\d+M)?(?:\d+(?:[.,]\d+)?S)?)?)$/;

function isUrl(value: string): boolean {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

function isIpv6(value: string): boolean {
  if (value.length > 45) return false;
  const halves = value.split("::");
  if (halves.length > 2) return false;
  let groups = 0;
  for (let h = 0; h < halves.length; h++) {
    const half = halves[h] as string;
    if (half === "") continue;
    const parts = half.split(":");
    for (let p = 0; p < parts.length; p++) {
      const part = parts[p] as string;
      const last = h === halves.length - 1 && p === parts.length - 1;
      if (/^[0-9a-f]{1,4}$/i.test(part)) groups += 1;
      else if (last && IPV4.test(part)) groups += 2;
      else return false;
    }
  }
  return halves.length === 2 ? groups < 8 : groups === 8;
}

function isCidr(value: string, address: (value: string) => boolean, bits: number): boolean {
  const slash = value.indexOf("/");
  if (slash === -1 || !address(value.slice(0, slash))) return false;
  const size = value.slice(slash + 1);
  return /^(?:0|[1-9]\d{0,2})$/.test(size) && Number(size) <= bits;
}

const isBase64Url = (value: string): boolean => value.length % 4 !== 1 && BASE64URL.test(value);

function isJwt(value: string): boolean {
  const parts = value.split(".");
  if (parts.length !== 3 || !parts.every(isBase64Url)) return false;
  try {
    const header = JSON.parse(atob((parts[0] as string).replace(/-/g, "+").replace(/_/g, "/")));
    return typeof header === "object" && header !== null && typeof header.alg === "string";
  } catch {
    return false;
  }
}

function isDate(value: string): boolean {
  const match = DATE.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (month < 1 || month > 12 || day < 1) return false;
  if (month !== 2) return day <= (month === 4 || month === 6 || month === 9 || month === 11 ? 30 : 31);
  return day <= (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28);
}

export interface DateTimeOptions {
  /** Accept UTC offsets such as `+02:00`, in addition to `Z`. */
  offset?: boolean;
  /** Accept values without a time zone. */
  local?: boolean;
  message?: Message;
}

function isDateTime(value: string, options: DateTimeOptions): boolean {
  if (value[10] !== "T" || !isDate(value.slice(0, 10))) return false;
  const time = value.slice(11);
  if (time.endsWith("Z")) return TIME.test(time.slice(0, -1));
  if (OFFSET.test(time)) return options.offset === true && TIME.test(time.slice(0, -6));
  return options.local === true && TIME.test(time);
}

export const email = (message?: Message): StringSchema => make("email", (v) => EMAIL.test(v), message);
export const url = (message?: Message): StringSchema => make("url", isUrl, message);
export const uuid = (message?: Message): StringSchema => make("uuid", (v) => UUID.test(v), message);
export const ulid = (message?: Message): StringSchema => make("ulid", (v) => ULID.test(v), message);
export const nanoid = (message?: Message): StringSchema => make("nanoid", (v) => NANOID.test(v), message);
export const ipv4 = (message?: Message): StringSchema => make("ipv4", (v) => IPV4.test(v), message);
export const ipv6 = (message?: Message): StringSchema => make("ipv6", isIpv6, message);
export const cidrv4 = (message?: Message): StringSchema =>
  make("cidrv4", (v) => isCidr(v, (a) => IPV4.test(a), 32), message);
export const cidrv6 = (message?: Message): StringSchema => make("cidrv6", (v) => isCidr(v, isIpv6, 128), message);
export const base64 = (message?: Message): StringSchema =>
  make("base64", (v) => v.length % 4 === 0 && BASE64.test(v), message);
export const base64url = (message?: Message): StringSchema => make("base64url", isBase64Url, message);
export const hex = (message?: Message): StringSchema => make("hex", (v) => HEX.test(v), message);
export const e164 = (message?: Message): StringSchema => make("e164", (v) => E164.test(v), message);
export const jwt = (message?: Message): StringSchema => make("jwt", isJwt, message);
export const isoDate = (message?: Message): StringSchema => make("isoDate", isDate, message);
export const isoTime = (message?: Message): StringSchema => make("isoTime", (v) => TIME.test(v), message);
export const isoDateTime = (options: DateTimeOptions = {}): StringSchema =>
  make("isoDateTime", (v) => isDateTime(v, options), options.message);
export const isoDuration = (message?: Message): StringSchema => make("isoDuration", (v) => DURATION.test(v), message);
