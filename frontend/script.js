const IS_LOCAL =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1" ||
  window.location.protocol === "file:";
const LOCAL_API_URL = "http://127.0.0.1:8000/predict";
// TODO: Replace with your deployed Render backend URL (keep the /predict path)
const RENDER_API_URL = "https://mental-health-score-hhgj.onrender.com/predict";
const API_URL = IS_LOCAL ? LOCAL_API_URL : RENDER_API_URL;
const REQUEST_TIMEOUT_MS = 90000;
const SLOW_REQUEST_MS = 4000;
const MIN_SCORE = 3.6, MAX_SCORE = 9.4; // lowest and highest leaf values in the trained forest

const $ = (id) => document.getElementById(id);
const form = $("form");
const fields = [...form.querySelectorAll("input, select")];
const themeToggle = $("theme-toggle");
const themeLabel = $("theme-label");
const themeQuery = window.matchMedia("(prefers-color-scheme: dark)");
let busy = false;

function getSavedTheme() {
  try {
    const saved = localStorage.getItem("theme");
    return saved === "dark" || saved === "light" ? saved : null;
  } catch {
    return null;
  }
}

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const isDark = theme === "dark";
  const nextLabel = isDark ? "Switch to light mode" : "Switch to dark mode";
  themeLabel.textContent = isDark ? "Light" : "Dark";
  themeToggle.setAttribute("aria-label", nextLabel);
  themeToggle.setAttribute("title", nextLabel);
}

applyTheme(getSavedTheme() || (themeQuery.matches ? "dark" : "light"));

themeToggle.addEventListener("click", () => {
  const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(next);
  try {
    localStorage.setItem("theme", next);
  } catch {}
});

themeQuery.addEventListener("change", (event) => {
  if (!getSavedTheme()) applyTheme(event.matches ? "dark" : "light");
});

function getCondition(score) {
  if (score < 5.5) {
    return {
      level: "low",
      label: "Needs attention",
      tip: "Consider talking to someone you trust or reaching out to a counsellor.",
    };
  }
  if (score < 7.5) {
    return {
      level: "moderate",
      label: "Moderate",
      tip: "It may help to check in on your sleep, stress levels and screen time.",
    };
  }
  return {
    level: "good",
    label: "Good",
    tip: "You’re doing well—keep up the healthy habits that support you.",
  };
}

function updateCondition(state, score) {
  const box = $("condition");
  if (state !== "done" || typeof score !== "number") {
    box.hidden = true;
    delete box.dataset.level;
    $("condition-label").textContent = "";
    $("condition-tip").textContent = "";
    return;
  }
  const { level, label, tip } = getCondition(score);
  box.dataset.level = level;
  $("condition-label").textContent = label;
  $("condition-tip").textContent = tip;
  box.hidden = false;
}

function setState(state, message, score) {
  $("result").dataset.state = state;
  $("message").textContent = message;
  updateCondition(state, score);
  if (score === undefined) return;
  $("score").textContent = score === null ? "–" : score;
  const share = score === null ? 0 : Math.min(1, Math.max(0, (score - MIN_SCORE) / (MAX_SCORE - MIN_SCORE)));
  $("arc").style.strokeDasharray = `${share * 75} 100`;
  $("arc").style.opacity = share > 0 ? 1 : 0;
}

function showError(field, text) {
  field.setAttribute("aria-invalid", Boolean(text));
  $(`${field.id}-err`).textContent = text;
}

function check(field) {
  let text = "";
  const v = field.validity;
  if (v.badInput) text = "Enter a number.";
  else if (field.value === "") text = "This field is required.";
  else if (v.rangeUnderflow || v.rangeOverflow)
    text = field.max ? `Use a value from ${field.min} to ${field.max}.` : `Use ${field.min} or more.`;
  else if (v.stepMismatch) text = "Use a whole number.";
  showError(field, text);
  return !text;
}

function buildPayload() {
  return Object.fromEntries(
    fields.map((f) => [f.name, f.type === "number" ? Number(f.value) : f.value])
  );
}

function setBusy(value) {
  busy = value;
  $("submit").disabled = $("reset").disabled = value;
  fields.forEach((f) => (f.disabled = value));
  $("submit").textContent = value ? "Predicting…" : "Predict Score";
}

// FastAPI sends 422 errors as { detail: [{ loc: ["body", "age"], msg: "..." }] }
function handleValidation(detail) {
  if (!Array.isArray(detail)) return "The server rejected the input.";
  return detail.map((item) => {
    const name = item.loc[item.loc.length - 1];
    const field = fields.find((f) => f.name === name);
    if (field) showError(field, item.msg);
    return `${name}: ${item.msg}`;
  }).join("; ");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (busy) return;

  const invalid = fields.filter((f) => !check(f));
  if (invalid.length) {
    invalid[0].focus();
    setState("error", "Fix the highlighted fields, then try again.", null);
    return;
  }

  const payload = buildPayload(); // read values before the fields are disabled
  setBusy(true);
  setState("loading", "Running the model…", null);
  if (window.innerWidth <= 850) $("result").scrollIntoView({ behavior: "smooth" });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const slowTimer = setTimeout(() => {
    if ($("result").dataset.state === "loading") {
      $("message").textContent = "Server is waking up, please wait…";
    }
  }, SLOW_REQUEST_MS);

  try {
    const response = await fetch(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (response.status === 422) {
      const body = await response.json();
      setState("error", handleValidation(body.detail));
    } else if (!response.ok) {
      setState("error", `Server error ${response.status}. Check the FastAPI terminal for details.`);
    } else {
      const data = await response.json();
      const score = data.predicted_mental_health_score;
      if (typeof score !== "number") throw new Error("bad response");
      setState("done", "Your predicted mental health score.", score);
    }
  } catch (error) {
    let text = IS_LOCAL
      ? "Could not reach the backend. Check that FastAPI is running at http://127.0.0.1:8000."
      : "Could not reach the backend server. Please try again in a moment.";
    if (error.name === "AbortError") text = "The server took too long to respond. Try again.";
    else if (error.message === "bad response" || error instanceof SyntaxError)
      text = "The server sent an unexpected response.";
    setState("error", text);
  } finally {
    clearTimeout(slowTimer);
    clearTimeout(timer);
    setBusy(false);
  }
});

form.addEventListener("input", (event) => {
  showError(event.target, "");
  if ($("result").dataset.state === "done")
    setState("stale", "Inputs changed. Select Predict Score to update the result.");
});

form.addEventListener("reset", () => {
  fields.forEach((f) => showError(f, ""));
  setState("empty", "Fill in the form and select Predict Score to see your result.", null);
});
