const els = {
  statusText: document.getElementById("statusText"),
  toggleBtn: document.getElementById("toggleBtn"),
  checkNowBtn: document.getElementById("checkNowBtn"),
  testAlertBtn: document.getElementById("testAlertBtn"),
  bookLink: document.getElementById("bookLink"),
  configForm: document.getElementById("configForm"),
  movieId: document.getElementById("movieId"),
  cinemaId: document.getElementById("cinemaId"),
  movieName: document.getElementById("movieName"),
  cinemaName: document.getElementById("cinemaName"),
  intervalMinutes: document.getElementById("intervalMinutes"),
  cooldownMinutes: document.getElementById("cooldownMinutes"),
  webhookUrl: document.getElementById("webhookUrl"),
  newEmail: document.getElementById("newEmail"),
  addEmailBtn: document.getElementById("addEmailBtn"),
  emailError: document.getElementById("emailError"),
  emailList: document.getElementById("emailList"),
  keepChecking: document.getElementById("keepChecking"),
  playSound: document.getElementById("playSound"),
  lastChecked: document.getElementById("lastChecked"),
  logList: document.getElementById("logList"),
};

let isRunning = false;

async function render() {
  const { config = {}, state = {} } = await browser.storage.local.get([
    "config",
    "state",
  ]);

  isRunning = Boolean(config.enabled);
  els.toggleBtn.textContent = isRunning ? "Stop" : "Start";
  els.toggleBtn.classList.toggle("running", isRunning);

  els.statusText.textContent = state.lastStatus || (isRunning ? "Monitoring" : "Idle");
  els.statusText.classList.toggle("active", isRunning);

  els.movieId.value = config.movieId ?? 723;
  els.cinemaId.value = config.cinemaId ?? 12;
  els.movieName.value = config.movieName ?? "Avengers: Doomsday";
  els.cinemaName.value = config.cinemaName ?? "Cineflix (Itahari)";
  els.intervalMinutes.value = config.intervalMinutes ?? 3;
  els.cooldownMinutes.value = config.cooldownMinutes ?? 30;
  els.webhookUrl.value = config.webhookUrl ?? "";
  els.keepChecking.checked = config.keepChecking ?? true;
  els.playSound.checked = config.playSound ?? true;

  renderEmails(Array.isArray(config.emails) ? config.emails : []);

  els.bookLink.href = `https://www.qfxcinemas.com/movie-details/${els.movieId.value}/1/3`;

  els.lastChecked.textContent = state.lastCheckTime
    ? `Last: ${new Date(state.lastCheckTime).toLocaleTimeString()}`
    : "Never";

  els.logList.replaceChildren();
  const logs = state.logs || [];
  if (logs.length === 0) {
    const li = document.createElement("li");
    li.textContent = "No logs yet.";
    els.logList.appendChild(li);
  } else {
    for (const line of logs) {
      const li = document.createElement("li");
      li.textContent = line;
      els.logList.appendChild(li);
    }
  }
}

function renderEmails(emails) {
  els.emailList.replaceChildren();
  for (const email of emails) {
    const li = document.createElement("li");
    li.className = "email-chip";

    const span = document.createElement("span");
    span.textContent = email;

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "email-remove";
    removeBtn.textContent = "×";
    removeBtn.title = `Remove ${email}`;
    removeBtn.addEventListener("click", async () => {
      const { config = {} } = await browser.storage.local.get("config");
      const nextEmails = (config.emails || []).filter((item) => item !== email);
      await browser.storage.local.set({ config: { ...config, emails: nextEmails } });
      await render();
    });

    li.append(span, removeBtn);
    els.emailList.appendChild(li);
  }
}

async function addEmail() {
  const email = els.newEmail.value.trim().toLowerCase();
  els.emailError.hidden = true;

  if (!email) return;

  const isValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  if (!isValid) {
    els.emailError.textContent = "Enter a valid email address.";
    els.emailError.hidden = false;
    return;
  }

  const { config = {} } = await browser.storage.local.get("config");
  const current = Array.isArray(config.emails) ? config.emails : [];
  if (current.includes(email)) {
    els.emailError.textContent = "This email is already added.";
    els.emailError.hidden = false;
    return;
  }

  await browser.storage.local.set({
    config: { ...config, emails: [...current, email] },
  });
  els.newEmail.value = "";
  await render();
}

els.addEmailBtn.addEventListener("click", addEmail);

els.newEmail.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addEmail();
  }
});

async function saveConfig() {
  const { config: existing = {} } = await browser.storage.local.get("config");
  const updated = {
    ...existing,
    movieId: Number(els.movieId.value) || 723,
    cinemaId: Number(els.cinemaId.value) || 12,
    movieName: els.movieName.value.trim() || "Avengers: Doomsday",
    cinemaName: els.cinemaName.value.trim() || "Cineflix (Itahari)",
    intervalMinutes: Math.max(1, Number(els.intervalMinutes.value) || 3),
    cooldownMinutes: Math.max(1, Number(els.cooldownMinutes.value) || 30),
    webhookUrl: els.webhookUrl.value.trim(),
    keepChecking: els.keepChecking.checked,
    playSound: els.playSound.checked,
  };
  await browser.storage.local.set({ config: updated });
  return updated;
}

els.configForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const updated = await saveConfig();
  if (updated.enabled) {
    await browser.runtime.sendMessage({ type: "START" });
  }
  await render();
});

els.toggleBtn.addEventListener("click", async () => {
  await saveConfig();
  await browser.runtime.sendMessage({ type: isRunning ? "STOP" : "START" });
  await render();
});

els.checkNowBtn.addEventListener("click", async () => {
  await saveConfig();
  await browser.runtime.sendMessage({ type: "CHECK_NOW" });
  await render();
});

els.testAlertBtn.addEventListener("click", async () => {
  await saveConfig();
  if (els.playSound.checked) {
    try {
      const audio = new Audio(browser.runtime.getURL("alert.wav"));
      audio.play().catch(() => {});
    } catch {}
  }
  await browser.runtime.sendMessage({ type: "TEST_ALERT" });
  await render();
});

browser.storage.onChanged.addListener(() => {
  render();
});

render();
