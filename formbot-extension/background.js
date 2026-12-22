// background.js - Service worker for scheduling, tab management, and support link

importScripts("/popup/config.js");

const DAY_MAP = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const STATUS_KEY = "formbot_status"; // last result per form, shown in the popup
const MISSED_PREFIX = "formbot_missed_";
const MISSED_AFTER_MS = 10 * 60 * 1000;

// ─── Alarm handler (scheduled form fills) ────────────────────────────────────
chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm.name.startsWith("formbot_")) return;

  const formId = alarm.name.replace("formbot_", "");
  const { forms = {} } = await chrome.storage.local.get("forms");
  const form = forms[formId];

  // Forms with dummy data are never run on a schedule
  if (!form || !form.schedule?.enabled || form.usesDummy) return;

  const { repeat, days } = form.schedule;

  // Re-schedule before filling, so a failed fill never stops the schedule
  if (repeat === "once") {
    form.schedule.enabled = false;
    await chrome.storage.local.set({ forms });
  } else {
    scheduleNextAlarm(formId, form.schedule);
  }

  // Fired long after its time (browser closed or computer asleep): ask first
  if (Date.now() - alarm.scheduledTime > MISSED_AFTER_MS) {
    await reportMissed(form, alarm.scheduledTime);
    return;
  }

  // Never fill a weekly form on a day the user did not pick
  if (repeat === "weekly" && days?.length > 0) {
    const today = new Date().getDay();
    if (!days.some((d) => DAY_MAP[d] === today)) return;
  }

  await openAndFill(form, false);
});

// ─── Keep alarms in step with the saved schedules ───────────────────────────
// Recreates lost alarms. After an update it also corrects weekly alarms made by
// older versions. Overdue alarms are left alone so they are reported as missed.
async function syncAlarms(fixWeekly) {
  const { forms = {} } = await chrome.storage.local.get("forms");
  for (const form of Object.values(forms)) {
    const { enabled, repeat } = form.schedule || {};
    if (!enabled || repeat === "once") continue;
    const alarm = await chrome.alarms.get(`formbot_${form.id}`);
    if (!alarm || (fixWeekly && repeat === "weekly" && alarm.scheduledTime > Date.now())) {
      scheduleNextAlarm(form.id, form.schedule);
    }
  }
}
chrome.runtime.onInstalled.addListener(() => syncAlarms(true));
chrome.runtime.onStartup?.addListener(() => syncAlarms(false));

// ─── Missed runs ─────────────────────────────────────────────────────────────
async function reportMissed(form, scheduledTime) {
  const when = new Date(scheduledTime).toLocaleString([], {
    weekday: "short", hour: "numeric", minute: "2-digit",
  });
  await setStatus(form.id, "missed", `Missed the run set for ${when}`);
  chrome.notifications.create(MISSED_PREFIX + form.id, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "FormBot – Missed Run",
    message: `"${form.name}" was not filled on time (${when}). Fill it now?${
      form.autoSubmit ? " It will be submitted automatically." : ""
    }`,
    buttons: [{ title: "Fill now" }],
    requireInteraction: true,
  });
}

async function fillMissed(notificationId) {
  if (!notificationId.startsWith(MISSED_PREFIX)) return;
  chrome.notifications.clear(notificationId);
  const { forms = {} } = await chrome.storage.local.get("forms");
  const form = forms[notificationId.slice(MISSED_PREFIX.length)];
  if (form) await openAndFill(form, true);
}
chrome.notifications.onClicked?.addListener(fillMissed);
chrome.notifications.onButtonClicked?.addListener(fillMissed);

// ─── Last result of each form ────────────────────────────────────────────────
let statusQueue = Promise.resolve(); // one write at a time

function setStatus(formId, type, text, changes = {}) {
  statusQueue = statusQueue
    .then(async () => {
      const { [STATUS_KEY]: all = {} } = await chrome.storage.local.get(STATUS_KEY);
      all[formId] = {
        type,
        text,
        at: Date.now(),
        missing: changes.missing || [],
        added: changes.added || [],
      };
      await chrome.storage.local.set({ [STATUS_KEY]: all });
    })
    .catch((err) => console.error("FormBot could not save the result:", err));
  return statusQueue;
}

// Question titles saved with the form, used to spot newly added questions.
// Manually entered lists are incomplete, so they are not compared.
function knownTitles(form) {
  if (!form.fields?.length || form.fields.some((f) => f.manual)) return null;
  return form.fields.map((f) => f.title);
}

function describeChanges(result) {
  const parts = [];
  if (result?.missing?.length) parts.push(`not found: ${result.missing.join(", ")}`);
  if (result?.added?.length) parts.push(`new: ${result.added.join(", ")}`);
  return parts.length ? ` The form has changed (${parts.join("; ")}).` : "";
}

// ─── Handle messages from content / popup ────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.action === "SCHEDULE_FORM") {
    scheduleNextAlarm(msg.formId, msg.schedule);
    sendResponse({ ok: true });
  }

  if (msg.action === "CANCEL_SCHEDULE") {
    chrome.alarms.clear(`formbot_${msg.formId}`);
    sendResponse({ ok: true });
  }

  // Filling runs here because the popup closes as soon as a new tab is focused
  if (msg.action === "FILL_NOW") {
    openAndFill(msg.form, true);
    sendResponse({ ok: true });
  }

  // ─── Support and feedback links, opened in a new tab ───
  if (msg.action === "OPEN_SUPPORT_LINK") {
    const links = {
      support: CONFIG.KOFI_URL,
      bug: CONFIG.BUG_REPORT_URL,
      feature: CONFIG.FEATURE_REQUEST_URL,
    };
    const url = links[msg.link || "support"];
    if (url) chrome.tabs.create({ url });
    sendResponse({ ok: Boolean(url) });
  }
});

// ─── Open a form in a tab, fill it, and report the real outcome ──────────────
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function openAndFill(form, active) {
  // Dummy data is only ever submitted by the user
  const autoSubmit = Boolean(form.autoSubmit && !form.usesDummy);

  try {
    const tab = await chrome.tabs.create({ url: form.url, active });

    const isReady = async (t) => {
      if (t.status !== "complete") return false;
      return (await chrome.tabs.sendMessage(t.id, { action: "PING" }))?.ok;
    };

    let ready = await waitFor(tab.id, isReady);
    if (ready) {
      await sleep(1500); // give the form JS time to render

      // Dropdowns need the form reopened with those answers in the link
      const prefill = await chrome.tabs.sendMessage(tab.id, {
        action: "GET_PREFILL_URL",
        answers: form.answers,
      });
      if (prefill?.url) {
        await chrome.tabs.update(tab.id, { url: prefill.url });
        ready = await waitFor(tab.id, isReady);
        if (ready) await sleep(1500);
      }
    }
    if (!ready) {
      await chrome.tabs.update(tab.id, { active: true });
      await setStatus(form.id, "failed", "Could not open the form");
      notify(
        "FormBot – Could Not Fill Form",
        `"${form.name}" did not load. Check that you are signed in and the link works.`,
      );
      return;
    }

    // Make tab active so user sees the overlay
    if (!autoSubmit) {
      await chrome.tabs.update(tab.id, { active: true });
    }

    const result = await fillAllPages(tab.id, form);
    const counts = `${result.filled} of ${result.total} answers filled`;
    const changes = describeChanges(result);

    // Only auto-submit when every answer made it in and the last page is reached
    result.submitting = Boolean(
      autoSubmit && result.complete && result.onLastPage &&
      (await chrome.tabs.sendMessage(tab.id, { action: "SUBMIT" }))?.ok,
    );

    if (!result.submitting) {
      await chrome.tabs.sendMessage(tab.id, {
        action: "SHOW_OVERLAY",
        filled: result.filled,
        total: result.total,
        changed: result.missing.length + result.added.length > 0,
        notes: result.notes,
      });
    }

    if (!autoSubmit) {
      await setStatus(
        form.id,
        result.complete ? "filled" : "incomplete",
        `${counts}, ready for you to ${result.onLastPage ? "submit" : "finish"}`,
        result,
      );
      if (changes) notify("FormBot – Form Changed", `"${form.name}":${changes}`);
      return;
    }

    if (!result.submitting) {
      await chrome.tabs.update(tab.id, { active: true });
      await setStatus(form.id, "incomplete", `Not submitted, ${counts}`, result);
      notify(
        "FormBot – Form NOT Submitted",
        `"${form.name}": ${counts}. Please review and submit it yourself.${changes}`,
      );
      return;
    }

    // The confirmation page is at /formResponse and has no questions on it
    const confirmed = await waitFor(tab.id, async (t) => {
      if (t.status !== "complete" || !t.url?.includes("/formResponse")) return false;
      const status = await chrome.tabs.sendMessage(t.id, { action: "GET_STATUS" });
      return status?.questions === 0;
    });

    if (confirmed) {
      await setStatus(form.id, "submitted", "Submitted", result);
      notify(
        "FormBot – Form Submitted ✓",
        `"${form.name}": ${result.filled} answers filled and form submitted.${changes}`,
      );
    } else {
      await chrome.tabs.update(tab.id, { active: true });
      await setStatus(form.id, "unconfirmed", "Submission not confirmed", result);
      notify(
        "FormBot – Submission Not Confirmed",
        `"${form.name}" may not have been submitted. Please check the form tab.`,
      );
    }
  } catch (err) {
    console.error("FormBot fill failed:", err);
    await setStatus(form.id, "failed", "Could not fill the form");
    notify("FormBot – Could Not Fill Form", `Something went wrong with "${form.name}".`);
  }
}

// ─── Fill every page of a multi-page form ────────────────────────────────────
// Fills the page on screen, clicks "Next", and repeats. Stops on the last page,
// when the form will not move on, or at a required file upload.
const MAX_PAGES = 30;

async function fillAllPages(tabId, form) {
  const answers = form.answers || {};
  const succeeded = new Set();
  const failed = new Set();
  const added = new Set();
  const files = [];
  let notInForm = null; // saved answers no page found in the form data
  let page = null;
  let blocked = false;

  for (let n = 0; n < MAX_PAGES; n++) {
    page = await chrome.tabs.sendMessage(tabId, {
      action: "FILL_PAGE",
      answers,
      knownTitles: knownTitles(form),
    });
    if (!page) break;

    page.succeeded.forEach((key) => succeeded.add(key));
    page.failed.forEach((key) => failed.add(key));
    page.added.forEach((title) => added.add(title));
    files.push(...page.files);
    if (page.notInForm) {
      const here = new Set(page.notInForm);
      notInForm = notInForm ? new Set([...notInForm].filter((k) => here.has(k))) : here;
    }

    if (!page.hasNext || page.files.length) break;

    if (!(await chrome.tabs.sendMessage(tabId, { action: "NEXT_PAGE" }))?.ok) break;
    let refused = false;
    const moved = await waitFor(tabId, async (t) => {
      if (t.status !== "complete") return false;
      const ping = await chrome.tabs.sendMessage(t.id, { action: "PING" });
      if (ping?.blocked) refused = true;
      return ping?.ok;
    });
    if (!moved || refused) {
      blocked = true;
      break;
    }
    await sleep(1500); // give the new page time to render
  }

  failed.forEach((key) => succeeded.delete(key));
  const seen = new Set([...succeeded, ...failed]);
  // Without form data, any answer not met on the pages visited counts as missing
  const missing = Object.keys(answers).filter(
    (key) => !seen.has(key) && (!notInForm || notInForm.has(key)),
  );

  const notes = [];
  if (failed.size) notes.push(`Not filled: ${[...failed].join(", ")}`);
  if (files.length) notes.push(`Attach your file for: ${files.join(", ")}, then continue.`);
  if (blocked) notes.push("Could not go to the next page. Check this page for errors.");

  return {
    filled: succeeded.size,
    total: seen.size + missing.length,
    complete: Boolean(page) && seen.size > 0 && !failed.size && !missing.length && !files.length && !blocked,
    onLastPage: Boolean(page?.hasSubmit && !page.hasNext),
    missing,
    added: [...added],
    notes,
  };
}

// Poll a tab until check(tab) is truthy. Returns false on timeout or closed tab.
async function waitFor(tabId, check, attempts = 60) {
  for (let i = 0; i < attempts; i++) {
    let tab;
    try {
      tab = await chrome.tabs.get(tabId);
    } catch {
      return false;
    }
    try {
      if (await check(tab)) return true;
    } catch {
      // content script not ready yet
    }
    await sleep(500);
  }
  return false;
}

function notify(title, message) {
  chrome.notifications.create({
    type: "basic",
    iconUrl: "icons/icon48.png",
    title,
    message,
  });
}

// ─── Schedule alarm based on schedule config ─────────────────────────────────
function scheduleNextAlarm(formId, schedule) {
  chrome.alarms.create(`formbot_${formId}`, {
    when: getNextRun(schedule, new Date()),
  });
}

// time = "HH:MM", repeat = "daily"|"weekly"|"once"
function getNextRun({ time, repeat, days }, now) {
  const [hours, minutes] = time.split(":").map(Number);
  const targetDays =
    repeat === "weekly" && days?.length > 0 ? days.map((d) => DAY_MAP[d]) : null;

  // Up to 7 days ahead, so "same weekday next week" is reachable
  for (let i = 0; i <= 7; i++) {
    const candidate = new Date(now);
    candidate.setDate(now.getDate() + i);
    candidate.setHours(hours, minutes, 0, 0);
    if (candidate <= now) continue;
    if (!targetDays || targetDays.includes(candidate.getDay())) {
      return candidate.getTime();
    }
  }
}
