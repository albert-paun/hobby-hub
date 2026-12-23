import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.reject(new Error("no backend"))) }));
import { activityCard, courseBar } from "../components/activityCard";
import { segmentBar } from "../components/progressBar";
import { catalog, progressView, skillCatalog } from "./fixtures";

const progress = { stepsDone: 3, stepsTotal: 7, pagesRead: 9, pagesTotal: 14, currentStep: 4 };

describe("head start", () => {
  it("leads the step bar with a filled Set up part that counts as one done", () => {
    const bar = segmentBar(7, [1, 2, 3], 4, { setup: true });
    expect(bar.getAttribute("aria-valuemax")).toBe("8");
    expect(bar.getAttribute("aria-valuenow")).toBe("4");
    expect(bar.getAttribute("aria-valuetext")).toBe("Setup done and 3 of 7 steps done");
    const setup = bar.querySelector<HTMLElement>(".seg-setup")!;
    expect(setup.title).toBe("Setup done");
    // Not a step: it has no data-step, so clicking it goes nowhere.
    expect(setup.hasAttribute("data-step")).toBe(false);
    expect(bar.firstElementChild).toBe(setup);
    expect(bar.querySelectorAll(".seg")).toHaveLength(7);
  });
  it("is left out without setup", () => {
    const bar = segmentBar(7, [1, 2, 3], 4);
    expect(bar.querySelector(".seg-setup")).toBeNull();
    expect(bar.getAttribute("aria-valuemax")).toBe("7");
    expect(bar.getAttribute("aria-valuetext")).toBe("3 of 7 steps done");
  });
  it("fills a set-up course to (1 + done) / (1 + total) and says so", () => {
    const set = courseBar(progress, false, true);
    expect(set.querySelector(".fill-bar")!.getAttribute("aria-valuenow")).toBe("50");
    expect(set.querySelector(".course-progress-label")!.textContent).toBe("Setup done \u00b7 3 of 7 steps done \u00b7 9 of 14 pages read");
    // Set up with nothing done is never at 0.
    expect(courseBar({ ...progress, stepsDone: 0 }, false, true).querySelector(".fill-bar")!.getAttribute("aria-valuenow")).toBe("13");
    const notSet = courseBar(progress, false);
    expect(notSet.querySelector(".fill-bar")!.getAttribute("aria-valuenow")).toBe("43");
    expect(notSet.querySelector(".course-progress-label")!.textContent).toBe("3 of 7 steps done \u00b7 9 of 14 pages read");
    expect(courseBar(progress, true, true).querySelector(".course-progress-label")!.textContent).toBe("Finished");
  });
});

describe("previews", () => {
  it("say what a locked card builds above its lock line", () => {
    const card = activityCard(skillCatalog.activities.find((a) => a.id === "python-tool-calling")!, progressView(), skillCatalog);
    const preview = card.querySelector(".preview")!;
    expect(preview.textContent).toBe("What you'll build: What Let the model call your Python functions makes.");
    expect(preview.nextElementSibling!.classList.contains("lock")).toBe(true);
  });
  it("are left out without a summary, and on unlocked cards", () => {
    expect(activityCard(catalog.activities.find((a) => a.id === "python-tool-calling")!, progressView(), catalog).querySelector(".preview")).toBeNull();
    expect(activityCard(skillCatalog.activities.find((a) => a.id === "bandit")!, progressView(), skillCatalog).querySelector(".preview")).toBeNull();
  });
});
