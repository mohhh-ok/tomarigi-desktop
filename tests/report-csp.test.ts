import { describe, expect, test } from "bun:test";
import { isReportView, reportCsp } from "@/lib/report-csp";

const directives = (policy: string) =>
  Object.fromEntries(
    policy.split(";").map((d) => {
      const [name, ...values] = d.trim().split(/\s+/);
      return [name, values];
    }),
  );

describe("the report window's policy", () => {
  for (const dev of [false, true]) {
    const d = directives(reportCsp(dev));
    test(`scripts only from the app, never inline or eval (dev ${dev})`, () => {
      expect(d["script-src"]).toEqual(["'self'"]);
    });
    test(`no network but the app's own and its IPC (dev ${dev})`, () => {
      for (const v of d["connect-src"]) expect(v).toMatch(/^('self'|ipc:|http:\/\/ipc\.localhost|ws:\/\/(localhost|127\.0\.0\.1):\*)$/);
      for (const name of ["img-src", "media-src"]) {
        expect(d[name]).toEqual(["tomarigi-report:", "http://tomarigi-report.localhost", "blob:"]);
      }
    });
    test(`no plugins, frames, workers, base or forms (dev ${dev})`, () => {
      for (const name of ["object-src", "frame-src", "worker-src", "base-uri", "form-action"]) expect(d[name]).toEqual(["'none'"]);
    });
  }

  test("the hot-reload socket only in a dev run", () => {
    expect(reportCsp(false)).not.toContain("ws:");
    expect(reportCsp(true)).toContain("ws://localhost:*");
  });

  test("only the report window takes it", () => {
    expect(isReportView("?view=report&id=20261203-120000-0123abcd")).toBe(true);
    expect(isReportView("?view=settings")).toBe(false);
    expect(isReportView("")).toBe(false);
  });
});
