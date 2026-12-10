import { expect, test } from "vitest";
import { createBrowserParkedStateReporter } from "./parked-state-reporter";

function createReporter() {
  const sent: Array<{ browserId: string; parked: boolean }> = [];
  const reporter = createBrowserParkedStateReporter((input) => sent.push(input));
  return { reporter, sent };
}

test("reports each park and present transition once", () => {
  const { reporter, sent } = createReporter();

  reporter.report("browser-a", true);
  reporter.report("browser-a", true);
  reporter.report("browser-a", false);
  reporter.report("browser-a", false);
  reporter.report("browser-a", false);
  reporter.report("browser-a", true);

  expect(sent).toEqual([
    { browserId: "browser-a", parked: true },
    { browserId: "browser-a", parked: false },
    { browserId: "browser-a", parked: true },
  ]);
});

test("tracks transitions per browser", () => {
  const { reporter, sent } = createReporter();

  reporter.report("browser-a", false);
  reporter.report("browser-b", false);
  reporter.report("browser-a", false);

  expect(sent).toEqual([
    { browserId: "browser-a", parked: false },
    { browserId: "browser-b", parked: false },
  ]);
});

test("reports a removed browser again as if it were new", () => {
  const { reporter, sent } = createReporter();

  reporter.report("browser-a", true);
  reporter.forget("browser-a");
  reporter.report("browser-a", true);

  expect(sent).toEqual([
    { browserId: "browser-a", parked: true },
    { browserId: "browser-a", parked: true },
  ]);
});

test("resends the last state when a browser's guest registers", () => {
  const { reporter, sent } = createReporter();

  reporter.resend("browser-a");
  reporter.report("browser-a", true);
  reporter.resend("browser-a");
  reporter.report("browser-a", true);

  expect(sent).toEqual([
    { browserId: "browser-a", parked: true },
    { browserId: "browser-a", parked: true },
  ]);
});

test("forgets every browser when cleared", () => {
  const { reporter, sent } = createReporter();

  reporter.report("browser-a", true);
  reporter.report("browser-b", false);
  reporter.clear();
  reporter.resend("browser-a");
  reporter.report("browser-b", false);

  expect(sent).toEqual([
    { browserId: "browser-a", parked: true },
    { browserId: "browser-b", parked: false },
    { browserId: "browser-b", parked: false },
  ]);
});
