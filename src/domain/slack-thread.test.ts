import { describe, expect, test } from "bun:test";
import { isLaterTs, isSlackPermalink, slackTsToDate } from "./slack-thread.ts";

describe("isLaterTs", () => {
  test("compares seconds, then the fraction as digits after the dot", () => {
    expect(isLaterTs("1797580119.919630", "1797580119.919629")).toBe(true);
    expect(isLaterTs("1797580120.000000", "1797580119.999999")).toBe(true);
    expect(isLaterTs("1797580119.919629", "1797580119.919629")).toBe(false);
    expect(isLaterTs("999999999.900000", "1000000000.100000")).toBe(false);
    expect(isLaterTs("5.1", "5.099999")).toBe(true);
    expect(isLaterTs("5.1", "5.100000")).toBe(false);
  });
});

test("slackTsToDate is the ts's second", () => {
  expect(slackTsToDate("1797579207.303329").toISOString()).toBe("2026-12-18T07:33:27.000Z");
});

test("isSlackPermalink accepts only https links into slack.com", () => {
  expect(isSlackPermalink("https://acme.slack.com/archives/C1/p1797579207303329")).toBe(true);
  expect(isSlackPermalink("https://slack.com/archives/C1/p1")).toBe(true);
  expect(isSlackPermalink("http://acme.slack.com/archives/C1/p1")).toBe(false);
  expect(isSlackPermalink("https://slack.com.evil.example/archives")).toBe(false);
  expect(isSlackPermalink("https://evilslack.com/archives")).toBe(false);
  expect(isSlackPermalink("javascript:alert(1)")).toBe(false);
  expect(isSlackPermalink("not a url")).toBe(false);
});
