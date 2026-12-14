const ALARM_NAME = "qfx-ticket-check";
const MAX_LOGS = 50;

const DEFAULT_CONFIG = {
  movieId: 723,
  movieName: "Avengers: Doomsday",
  cinemaId: 12,
  cinemaName: "Cineflix (Itahari)",
  intervalMinutes: 3,
  cooldownMinutes: 30,
  keepChecking: true,
  playSound: true,
  webhookUrl: "",
  emails: [],
  enabled: false,
};

const DEFAULT_STATE = {
  lastCheckTime: null,
  lastStatus: "Idle",
  lastShowCount: 0,
  lastAlertTime: null,
  logs: [],
};

function formatTime(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

async function getConfig() {
  const { config } = await browser.storage.local.get("config");
  return { ...DEFAULT_CONFIG, ...(config || {}) };
}

async function getState() {
  const { state } = await browser.storage.local.get("state");
  return { ...DEFAULT_STATE, ...(state || {}) };
}

async function appendLog(message) {
  const state = await getState();
  const entry = `[${formatTime()}] ${message}`;
  const logs = [entry, ...(state.logs || [])].slice(0, MAX_LOGS);
  await browser.storage.local.set({ state: { ...state, logs } });
}

async function updateState(patch) {
  const state = await getState();
  await browser.storage.local.set({ state: { ...state, ...patch } });
}

function playSound() {
  try {
    const audio = new Audio(browser.runtime.getURL("alert.wav"));
    return audio.play().catch(() => false);
  } catch {
    return Promise.resolve(false);
  }
}

async function sendWebhook(webhookUrl, payload) {
  if (!webhookUrl || !webhookUrl.startsWith("https://")) {
    return false;
  }
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function triggerAlert(config, showCount, isTest = false) {
  const bookingUrl = `https://www.qfxcinemas.com/movie-details/${config.movieId}/1/3`;
  const title = isTest
    ? `Test Alert: ${config.movieName}`
    : `Tickets Available: ${config.movieName}`;
  const message = `${config.cinemaName} — ${showCount} show(s) found. Click to open QFX booking page.`;

  await browser.notifications.create(`qfx-alert-${config.movieId}`, {
    type: "basic",
    iconUrl: browser.runtime.getURL("icons/icon-96.png"),
    title,
    message,
  });

  if (config.playSound) {
    await playSound();
  }

  const recipients = Array.isArray(config.emails) ? config.emails : [];
  if (recipients.length > 0) {
    await appendLog(`Email recipients: ${recipients.join(", ")}`);
  }

  if (config.webhookUrl) {
    const text = `${title}\n${config.cinemaName} (${showCount} shows)\n${bookingUrl}`;
    const ok = await sendWebhook(config.webhookUrl, {
      content: text,
      text,
      movieId: config.movieId,
      movieName: config.movieName,
      cinemaId: config.cinemaId,
      cinemaName: config.cinemaName,
      showCount,
      bookingUrl,
      emails: recipients,
      isTest,
    });
    await appendLog(ok ? "Webhook/relay alert sent." : "Webhook/relay alert failed.");
  }
}

async function checkTicketing() {
  const config = await getConfig();
  const apiUrl = `https://website-api.qfxcinemas.com/api/v3/external/movie-shows/${config.movieId}`;

  try {
    const response = await fetch(apiUrl, {
      headers: {
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const allShows = data?.Records?.data || [];

    const matchingShows = allShows.filter((show) => {
      const cinemaId =
        show?.cinema_id ||
        show?.cine_id ||
        show?.cinemaId ||
        show?.cinema?.cinema_id;
      return cinemaId != null && String(cinemaId) === String(config.cinemaId);
    });

    const showCount = matchingShows.length;
    const now = Date.now();

    if (showCount > 0) {
      await browser.action.setBadgeText({ text: String(showCount) });
      await browser.action.setBadgeBackgroundColor({ color: "#16a34a" });
      await updateState({
        lastCheckTime: now,
        lastStatus: `Available (${showCount} shows)`,
        lastShowCount: showCount,
      });
      await appendLog(`TICKETS AVAILABLE at ${config.cinemaName}! (shows: ${showCount})`);

      const state = await getState();
      const minutesSince = state.lastAlertTime
        ? (now - state.lastAlertTime) / 60000
        : Infinity;

      if (minutesSince >= config.cooldownMinutes) {
        await triggerAlert(config, showCount, false);
        await updateState({ lastAlertTime: now });
      } else {
        await appendLog(`Alert cooldown active (${minutesSince.toFixed(1)} min ago).`);
      }

      if (!config.keepChecking) {
        await stopMonitoring();
        await appendLog("Stopped monitor (Keep checking is disabled).");
      }
    } else {
      await browser.action.setBadgeText({ text: config.enabled ? "ON" : "" });
      await browser.action.setBadgeBackgroundColor({ color: "#b91c1c" });
      await updateState({
        lastCheckTime: now,
        lastStatus: "Not available yet",
        lastShowCount: 0,
      });
      await appendLog(`Not available yet in ${config.cinemaName} (shows: 0)`);
    }
  } catch (err) {
    await updateState({
      lastCheckTime: Date.now(),
      lastStatus: `Error: ${err.message}`,
    });
    await appendLog(`Error checking API: ${err.message}`);
  }
}

async function startMonitoring() {
  const config = await getConfig();
  const updated = { ...config, enabled: true };
  await browser.storage.local.set({ config: updated });
  await browser.alarms.clear(ALARM_NAME);
  await browser.alarms.create(ALARM_NAME, {
    periodInMinutes: Math.max(1, Number(updated.intervalMinutes) || 3),
  });
  await browser.action.setBadgeText({ text: "ON" });
  await browser.action.setBadgeBackgroundColor({ color: "#b91c1c" });
  await appendLog(
    `Started monitoring ${updated.movieName} at ${updated.cinemaName} (every ${updated.intervalMinutes} min).`
  );
  await checkTicketing();
}

async function stopMonitoring() {
  const config = await getConfig();
  await browser.storage.local.set({ config: { ...config, enabled: false } });
  await browser.alarms.clear(ALARM_NAME);
  await browser.action.setBadgeText({ text: "" });
  await updateState({ lastStatus: "Stopped" });
  await appendLog("Monitoring stopped.");
}

browser.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) {
    checkTicketing();
  }
});

browser.notifications.onClicked.addListener(async (notificationId) => {
  if (notificationId.startsWith("qfx-alert-")) {
    const config = await getConfig();
    await browser.tabs.create({
      url: `https://www.qfxcinemas.com/movie-details/${config.movieId}/1/3`,
    });
  }
});

browser.runtime.onInstalled.addListener(async () => {
  const { config } = await browser.storage.local.get("config");
  if (!config) {
    await browser.storage.local.set({ config: DEFAULT_CONFIG, state: DEFAULT_STATE });
  }
});

browser.runtime.onStartup.addListener(async () => {
  const config = await getConfig();
  if (config.enabled) {
    await browser.alarms.create(ALARM_NAME, {
      periodInMinutes: Math.max(1, Number(config.intervalMinutes) || 3),
    });
    await browser.action.setBadgeText({ text: "ON" });
    await browser.action.setBadgeBackgroundColor({ color: "#b91c1c" });
  }
});

browser.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "START") return startMonitoring();
  if (msg?.type === "STOP") return stopMonitoring();
  if (msg?.type === "CHECK_NOW") return checkTicketing();
  if (msg?.type === "TEST_ALERT") {
    return getConfig().then(async (config) => {
      await appendLog("Running alert test...");
      await triggerAlert(config, 1, true);
    });
  }
  return false;
});
