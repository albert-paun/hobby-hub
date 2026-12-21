// First-run setup: three short steps, each skippable. Finishing or skipping
// saves `onboarded: true`, so it shows once.
import { api, type Settings } from "../api";
import { setExtraBrowserHosts } from "../browserHosts";
import { navigate } from "../router";
import { clear, errorText, h } from "../ui/dom";
import { claudeSection, profileParts } from "./settings";

const STEPS = [
  {
    title: "What you already know",
    text: "Hobby Hub's AI features explain things at your level and never write your code for you. Tell them where you are starting from.",
  },
  {
    title: "Reading and writing",
    text: "Book suggestions skip what you have read and lean towards what you enjoyed. All of this is optional.",
  },
  {
    title: "Connect Claude",
    text: "Claude powers Understand my code, book suggestions and feedback on checks. Use Claude Code with your own sign-in, or an Anthropic API key. You can do this later in Settings.",
  },
];

export async function renderWelcome(root: HTMLElement): Promise<void> {
  let settings: Settings = await api.getSettings();
  const profile = profileParts(settings.profile);
  const claude = claudeSection(
    () => settings,
    (s) => {
      settings = s;
    },
  );
  const bodies = [profile.background, profile.interests, claude];
  let step = 0;
  const status = h("p", { class: "status welcome-status", role: "alert" });
  const title = h("h2", {});
  const text = h("p", { class: "muted" });
  const counter = h("p", { class: "welcome-step muted" });
  const body = h("div", { class: "welcome-body" });
  const back = h("button", { class: "btn btn-quiet welcome-back", onclick: () => show(step - 1) }, "Back");
  const next = h("button", { class: "btn btn-primary welcome-next", onclick: () => (step < STEPS.length - 1 ? show(step + 1) : void finish(true)) });
  const skip = h("button", { class: "btn btn-quiet welcome-skip", onclick: () => void finish(false) }, "Skip setup");
  function show(n: number) {
    step = n;
    counter.textContent = `Step ${n + 1} of ${STEPS.length}`;
    title.textContent = STEPS[n].title;
    text.textContent = STEPS[n].text;
    body.replaceChildren(bodies[n]);
    back.hidden = n === 0;
    next.textContent = n === STEPS.length - 1 ? "Finish" : "Next";
  }
  /** Saves what was entered (or nothing, when skipped) and goes Home. */
  async function finish(keep: boolean) {
    try {
      const next: Settings = keep ? { ...settings, profile: profile.read(), onboarded: true } : { ...settings, onboarded: true };
      settings = await api.saveSettings(next);
      setExtraBrowserHosts(settings.local.browser_only_hosts);
      navigate("home");
    } catch (e) {
      status.textContent = errorText(e);
    }
  }
  clear(root);
  root.append(
    h(
      "section",
      { class: "welcome" },
      h("h1", {}, "Welcome to Hobby Hub"),
      counter,
      title,
      text,
      body,
      status,
      h("div", { class: "welcome-actions" }, back, next, h("span", { class: "spacer" }), skip),
    ),
  );
  show(0);
}
