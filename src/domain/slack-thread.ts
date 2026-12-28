/**
 * Slack message timestamps ("ts", e.g. `1797579207.303329`): seconds since the epoch, a dot and a
 * per-channel sequence. They identify messages, so they are kept as text and compared exactly.
 */
export const SLACK_TS_PATTERN = /^\d{1,12}\.\d{1,9}$/;

/** The parts of a valid ts as numbers; the fraction is padded so "5.1" and "5.100000" are equal. */
function tsParts(ts: string): [number, number] {
  const [seconds = "0", fraction = "0"] = ts.split(".");
  return [Number(seconds), Number(fraction.padEnd(9, "0"))];
}

/** True when ts `a` is later than ts `b`. Both must match `SLACK_TS_PATTERN`. */
export function isLaterTs(a: string, b: string): boolean {
  const [aSeconds, aFraction] = tsParts(a);
  const [bSeconds, bFraction] = tsParts(b);
  return aSeconds === bSeconds ? aFraction > bFraction : aSeconds > bSeconds;
}

/** The instant a ts stands for, to the second. */
export function slackTsToDate(ts: string): Date {
  return new Date(tsParts(ts)[0] * 1000);
}

/** True for an https link into a Slack workspace (`slack.com` or one of its subdomains). */
export function isSlackPermalink(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" && (host === "slack.com" || host.endsWith(".slack.com"));
  } catch {
    return false;
  }
}
