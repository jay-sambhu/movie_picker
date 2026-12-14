#!/usr/bin/env node
/**
 * QFX Cinemas - Avengers: Doomsday Ticketing Checker (Itahari)
 * - Checks only Itahari (Cineflix)
 * - Multiple email recipients
 * - Keeps checking after first email (optional)
 * - Logs everything to a file
 */

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const nodemailer = require("nodemailer");
require("dotenv").config({ path: path.join(__dirname, ".env") });

// ====================== CONFIG ======================
const MOVIE_ID = 723;
const MOVIE_NAME = "Avengers: Doomsday";
const CINEMA_ID = 12;                   // Cineflix, Itahari
const CINEMA_NAME = "Cineflix (Itahari)";
const CHECK_INTERVAL_MINUTES = 3;       // Check every 3 minutes

const KEEP_CHECKING = true;             // Keep running after first email
const EMAIL_COOLDOWN_MINUTES = 30;      // Don't spam emails

// Email settings (loaded from .env)
const SMTP_SERVER = process.env.SMTP_SERVER || "smtp.gmail.com";
const SMTP_PORT = Number(process.env.SMTP_PORT) || 587;
const EMAIL_ADDRESS = process.env.EMAIL_ADDRESS || "";
const EMAIL_APP_PASSWORD = process.env.EMAIL_APP_PASSWORD || "";

const TO_EMAILS = (process.env.TO_EMAILS || "")
  .split(",")
  .map((e) => e.trim())
  .filter(Boolean);

// Log & sound files
const LOG_FILE = "qfx_ticketing_log.txt";
const SOUND_FILE = path.join(__dirname, "alert.wav");

const API_URL = `https://website-api.qfxcinemas.com/api/v3/external/movie-shows/${MOVIE_ID}`;
// ====================================================

function formatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  );
}

function log(message) {
  const line = `[${formatTimestamp()}] ${message}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_FILE, line + "\n", "utf-8");
  } catch (err) {
    console.error(`Failed to write log: ${err.message}`);
  }
}

async function checkTicketingItahari() {
  try {
    const response = await fetch(API_URL, {
      signal: AbortSignal.timeout(15000),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }

    const data = await response.json();
    const allShows = data?.Records?.data || [];

    const itahariShows = allShows.filter((show) => {
      const cinemaId =
        show?.cinema_id ||
        show?.cine_id ||
        show?.cinemaId ||
        show?.cinema?.cinema_id;
      return cinemaId != null && String(cinemaId) === String(CINEMA_ID);
    });

    return {
      available: itahariShows.length > 0,
      showCount: itahariShows.length,
      shows: itahariShows,
    };
  } catch (err) {
    log(`Error checking API: ${err.message}`);
    return { available: false, showCount: 0, shows: [] };
  }
}

async function sendEmail(showCount) {
  const subject = `🎟️ Tickets Available: ${MOVIE_NAME} - ${CINEMA_NAME}`;
  const body = `
Tickets for ${MOVIE_NAME} are now available at ${CINEMA_NAME}!

Number of shows found: ${showCount}

Book here:
https://www.qfxcinemas.com/movie-details/${MOVIE_ID}/1/3

Checked at: ${formatTimestamp()}
`.trim();

  const transporter = nodemailer.createTransport({
    host: SMTP_SERVER,
    port: SMTP_PORT,
    secure: false, // true for 465, false for 587 (STARTTLS)
    auth: {
      user: EMAIL_ADDRESS,
      pass: EMAIL_APP_PASSWORD,
    },
  });

  try {
    await transporter.sendMail({
      from: EMAIL_ADDRESS,
      to: TO_EMAILS.join(", "),
      subject,
      text: body,
    });
    log(`✅ Email sent successfully to: ${TO_EMAILS.join(", ")}`);
    return true;
  } catch (err) {
    log(`❌ Failed to send email: ${err.message}`);
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function playAlertSound() {
  if (!fs.existsSync(SOUND_FILE)) {
    log(`⚠️ Sound file not found: ${SOUND_FILE}`);
    return Promise.resolve(false);
  }

  const players = [
    ["paplay", [SOUND_FILE]],
    ["pw-play", [SOUND_FILE]],
    ["aplay", ["-q", SOUND_FILE]],
    ["ffplay", ["-nodisp", "-autoexit", "-loglevel", "quiet", SOUND_FILE]],
  ];

  return new Promise((resolve) => {
    const tryNext = (index) => {
      if (index >= players.length) {
        log("⚠️ No working audio player found to play alert sound.");
        resolve(false);
        return;
      }
      const [cmd, args] = players[index];
      execFile(cmd, args, (err) => {
        if (!err) {
          log(`🔊 Alert sound played (${path.basename(SOUND_FILE)})`);
          resolve(true);
        } else {
          tryNext(index + 1);
        }
      });
    };
    tryNext(0);
  });
}

async function main() {
  log("=".repeat(60));
  log(`Started monitoring: ${MOVIE_NAME}`);
  log(`Location          : ${CINEMA_NAME} (cinema_id=${CINEMA_ID})`);
  log(`Check interval    : ${CHECK_INTERVAL_MINUTES} minutes`);
  log(`Keep checking     : ${KEEP_CHECKING}`);
  log(`Email cooldown    : ${EMAIL_COOLDOWN_MINUTES} minutes`);
  log(`Recipients        : ${TO_EMAILS.join(", ")}`);
  log(`Log file          : ${path.resolve(LOG_FILE)}`);
  log("=".repeat(60));

  let lastEmailTime = null;

  while (true) {
    const { available, showCount } = await checkTicketingItahari();

    if (available) {
      log(`🎉 TICKETS AVAILABLE at ${CINEMA_NAME}! (shows: ${showCount})`);

      let shouldSend = true;
      if (lastEmailTime !== null) {
        const minutesSince = (Date.now() - lastEmailTime) / 60000;
        if (minutesSince < EMAIL_COOLDOWN_MINUTES) {
          shouldSend = false;
          log(`   Email cooldown active (${minutesSince.toFixed(1)} min ago)`);
        }
      }

      if (shouldSend) {
        const [, sent] = await Promise.all([
          playAlertSound(),
          sendEmail(showCount),
        ]);
        if (sent) {
          lastEmailTime = Date.now();
        }
      }

      if (!KEEP_CHECKING) {
        log("Stopping monitor (KEEP_CHECKING = false)");
        break;
      }
    } else {
      log(`Not available yet in Itahari (shows: ${showCount})`);
    }

    await sleep(CHECK_INTERVAL_MINUTES * 60 * 1000);
  }
}

process.on("SIGINT", () => {
  log("Stopped by user.");
  process.exit(0);
});

if (process.argv.includes("--test")) {
  (async () => {
    log("Running alert test (sound + email)...");
    await Promise.all([playAlertSound(), sendEmail(1)]);
    process.exit(0);
  })();
} else {
  main();
}
