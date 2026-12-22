// popup.js - saved forms list, add/edit wizard and settings

let currentStep = 1;
let extractedFields = []; // each field: { title, type, options, value, dummyValue, manual }
let editingId = null; // id of the saved form being edited, or null when adding
let autoSubmit = false;
let scheduleEnabled = false;
let selectedDays = [];
let wizardId = 0; // changes on reset, so a late form load is ignored

const DRAFT_KEY = "formbot_draft";
const PENDING_KEY = "formbot_pending_tab";
const STATUS_KEY = "formbot_status";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ─── Init ─────────────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
  setupTabs();
  setupScheduleControls();
  setupButtons();
  setupSettings();
  await renderFormsList();
  await restoreDraft();
  await showAddTabButton();
  await resumePendingLoad();

  // Show new results while the popup is open
  chrome.storage.onChanged?.addListener((changes) => {
    if (changes[STATUS_KEY]) renderFormsList();
  });
});

function setupTabs() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => showTab(tab.dataset.tab));
  });
}

function showTab(name) {
  document.querySelectorAll(".tab").forEach((t) =>
    t.classList.toggle("active", t.dataset.tab === name),
  );
  document.querySelectorAll(".view").forEach((v) =>
    v.classList.toggle("active", v.id === `tab-${name}`),
  );
}

function setupScheduleControls() {
  $("toggle-autosubmit").addEventListener("click", () => {
    autoSubmit = !autoSubmit;
    syncScheduleControls();
    saveDraft();
  });
  $("toggle-schedule").addEventListener("click", () => {
    scheduleEnabled = !scheduleEnabled;
    syncScheduleControls();
    saveDraft();
  });
  document.querySelectorAll(".day-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const day = btn.dataset.day;
      selectedDays = selectedDays.includes(day)
        ? selectedDays.filter((d) => d !== day)
        : [...selectedDays, day];
      syncScheduleControls();
      saveDraft();
    });
  });
  ["schedule-time", "schedule-repeat"].forEach((id) => {
    $(id).addEventListener("change", () => {
      syncScheduleControls();
      saveDraft();
    });
  });
}

// Draw step 3 from the current state
function syncScheduleControls() {
  const dummy = usesDummy(extractedFields);
  const auto = autoSubmit && !dummy;
  const scheduled = scheduleEnabled && !dummy;

  $("dummy-note").hidden = !dummy;
  $("toggle-autosubmit").disabled = dummy;
  $("toggle-schedule").disabled = dummy;
  $("toggle-autosubmit").setAttribute("aria-checked", String(auto));
  $("toggle-schedule").setAttribute("aria-checked", String(scheduled));
  $("schedule-options").hidden = !scheduled;
  $("days-picker").hidden = $("schedule-repeat").value !== "weekly";
  document.querySelectorAll(".day-btn").forEach((b) =>
    b.setAttribute("aria-pressed", String(selectedDays.includes(b.dataset.day))),
  );
}

function setupButtons() {
  $("btn-load-form").addEventListener("click", () => loadIntoWizard(false));
  $("btn-load-dummy").addEventListener("click", () => loadIntoWizard(true));
  $("btn-regenerate").addEventListener("click", () => {
    const skipped = fillDummyData(extractedFields);
    renderFieldInputs();
    saveDraft();
    reportDummy(skipped);
  });
  $("btn-manual-entry").addEventListener("click", manualEntry);
  $("btn-back-1").addEventListener("click", () => goToStep(1));
  $("btn-to-schedule").addEventListener("click", () => goToStep(3));
  $("btn-back-2").addEventListener("click", () => goToStep(2));
  $("btn-save-form").addEventListener("click", saveForm);
  $("btn-cancel").addEventListener("click", cancelWizard);
  $("btn-clear-all").addEventListener("click", clearAllForms);
  $("btn-support").addEventListener("click", () => openLink("support"));
  $("btn-add-tab").addEventListener("click", addCurrentTab);
  $("btn-export").addEventListener("click", exportForms);
  $("btn-import").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", importForms);
  ["form-url", "form-name"].forEach((id) =>
    $(id).addEventListener("input", () => saveDraft()),
  );
}

function setupSettings() {
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;

  $("theme-select").value = getThemePreference();
  $("theme-select").addEventListener("change", (e) => setThemePreference(e.target.value));

  $("btn-report-bug").hidden = !CONFIG.BUG_REPORT_URL;
  $("btn-suggest").hidden = !CONFIG.FEATURE_REQUEST_URL;
  $("feedback-box").hidden = !CONFIG.BUG_REPORT_URL && !CONFIG.FEATURE_REQUEST_URL;
  $("btn-report-bug").addEventListener("click", () => openLink("bug"));
  $("btn-suggest").addEventListener("click", () => openLink("feature"));
}

function openLink(link) {
  chrome.runtime.sendMessage({ action: "OPEN_SUPPORT_LINK", link });
}

function goToStep(n) {
  currentStep = n;
  [1, 2, 3].forEach((i) => {
    $(`step-${i}`).hidden = i !== n;
    $(`step-ind-${i}`).classList.toggle("active", i === n);
  });
  hideAlert();
  if (n === 3) syncScheduleControls();
  saveDraft();
}

// ─── Messages and confirmation ───────────────────────────────────────────────
function showAlert(message, type = "info", actions = []) {
  const el = $("add-alert");
  el.className = `alert alert-${type}`;
  el.textContent = message;
  if (actions.length) {
    const row = document.createElement("div");
    row.className = "alert-actions";
    actions.forEach(({ label, run }) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn";
      btn.textContent = label;
      btn.addEventListener("click", run);
      row.appendChild(btn);
    });
    el.appendChild(row);
  }
  el.hidden = false;
}

function hideAlert() {
  $("add-alert").hidden = true;
}

function askConfirm(message, okLabel) {
  const dialog = $("confirm-dialog");
  $("confirm-message").textContent = message;
  $("confirm-ok").textContent = okLabel;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "ok"), { once: true });
  });
}

// ─── Draft: keeps the wizard if the popup closes ─────────────────────────────
async function saveDraft() {
  const url = $("form-url").value.trim();
  const name = $("form-name").value.trim();
  if (!url && !name && !editingId && extractedFields.length === 0) return;

  await chrome.storage.local.set({
    [DRAFT_KEY]: {
      step: currentStep,
      url,
      name,
      fields: extractedFields,
      editingId,
      autoSubmit,
      scheduleEnabled,
      days: selectedDays,
      time: $("schedule-time").value,
      repeat: $("schedule-repeat").value,
    },
  });
}

async function restoreDraft() {
  const { [DRAFT_KEY]: draft } = await chrome.storage.local.get(DRAFT_KEY);
  if (!draft) return;
  // An edit interrupted before its questions loaded has nothing to restore
  if (draft.editingId && !draft.fields?.length) {
    await chrome.storage.local.remove([DRAFT_KEY, PENDING_KEY]);
    return;
  }
  fillWizard(draft);
  if (draft.step >= 2 || draft.editingId) showTab("add");
}

function fillWizard(state) {
  editingId = state.editingId || null;
  extractedFields = state.fields || [];
  autoSubmit = Boolean(state.autoSubmit);
  scheduleEnabled = Boolean(state.scheduleEnabled);
  selectedDays = [...(state.days || [])];
  $("form-url").value = state.url || "";
  $("form-name").value = state.name || "";
  $("schedule-time").value = state.time || "09:00";
  $("schedule-repeat").value = state.repeat || "daily";
  updateEditBanner();
  renderFieldInputs();
  syncScheduleControls();
  goToStep(extractedFields.length ? state.step || 1 : 1);
}

function updateEditBanner() {
  $("edit-banner").hidden = !editingId;
  $("edit-banner").textContent = editingId
    ? `Editing “${$("form-name").value || "Untitled Form"}”`
    : "";
  $("tab-add-button").textContent = editingId ? "Edit Form" : "+ Add Form";
}

async function resetWizard() {
  wizardId++;
  // Clear state first so nothing writes the old draft back
  $("form-url").value = "";
  $("form-name").value = "";
  fillWizard({});
  await chrome.storage.local.remove([DRAFT_KEY, PENDING_KEY]);
}

async function cancelWizard() {
  await resetWizard();
  showTab("home");
}

// ─── Read the questions from a form in a background tab ──────────────────────
function isFormUrl(value) {
  try {
    const { protocol, hostname, pathname } = new URL(value);
    if (protocol !== "https:") return false;
    return hostname === "forms.gle" ||
      (hostname === "docs.google.com" && pathname.startsWith("/forms/"));
  } catch {
    return false;
  }
}

// Resolves with the fields, or throws an Error with a message for the user
async function loadFields(url, { tabId, dummy = false } = {}) {
  if (!tabId) {
    tabId = (await chrome.tabs.create({ url, active: false })).id;
    await chrome.storage.local.set({ [PENDING_KEY]: { tabId, url, dummy } });
  }

  try {
    let signInNeeded = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      await sleep(500);
      let tab;
      try {
        tab = await chrome.tabs.get(tabId);
      } catch {
        throw new Error("The form tab was closed before it could be read.");
      }
      if (tab.status !== "complete") continue;

      // The address is only visible for Google Forms pages
      signInNeeded = !tab.url?.startsWith("https://docs.google.com/forms/");
      if (signInNeeded) {
        if (attempt < 10) continue; // a short link may still be redirecting
        break;
      }

      try {
        await chrome.tabs.sendMessage(tabId, { action: "PING" });
      } catch {
        continue; // content script not ready yet
      }
      await sleep(1500); // give the form time to render
      const response = await chrome.tabs.sendMessage(tabId, { action: "EXTRACT_FIELDS" });
      if (!response?.fields?.length) {
        throw new Error("No questions were found. Check that the link opens a form you can answer.");
      }
      return response.fields;
    }
    throw new Error(
      signInNeeded
        ? "This form needs you to sign in, or the link is not a form. Open it once, sign in, then try again."
        : "The form took too long to load.",
    );
  } finally {
    await chrome.storage.local.remove(PENDING_KEY);
    chrome.tabs.remove(tabId).catch(() => {});
  }
}

function setLoading(loading) {
  ["btn-load-form", "btn-load-dummy", "btn-manual-entry"].forEach((id) => {
    $(id).disabled = loading;
  });
}

async function loadIntoWizard(dummy, tabId) {
  const url = $("form-url").value.trim();
  if (!isFormUrl(url)) {
    showAlert("Enter a Google Forms link that starts with https://docs.google.com/forms/ or https://forms.gle/.", "error");
    $("form-url").focus();
    return;
  }

  const startedIn = wizardId;
  setLoading(true);
  showAlert("Reading the form in a background tab…");
  try {
    const fields = await loadFields(url, { tabId, dummy });
    if (startedIn !== wizardId) return;
    // Keep anything already typed for questions that are still there
    keepAnswers(fields, extractedFields);
    extractedFields = fields;
    const skipped = dummy ? fillDummyData(extractedFields) : null;
    renderFieldInputs();
    goToStep(2);
    if (skipped) reportDummy(skipped);
  } catch (err) {
    if (startedIn !== wizardId) return;
    showAlert(err.message, "error", [
      { label: "Try again", run: () => loadIntoWizard(dummy) },
      { label: "Enter manually", run: manualEntry },
    ]);
  } finally {
    setLoading(false);
  }
}

// The popup may close while a form is loading; pick up where it left off
async function resumePendingLoad() {
  const { [PENDING_KEY]: pending } = await chrome.storage.local.get(PENDING_KEY);
  if (!pending?.tabId) return;
  try {
    await chrome.tabs.get(pending.tabId);
  } catch {
    await chrome.storage.local.remove(PENDING_KEY);
    return;
  }
  $("form-url").value = pending.url;
  showTab("add");
  await loadIntoWizard(pending.dummy, pending.tabId);
}

function keepAnswers(target, source) {
  target.forEach((field) => {
    const old = source.find((f) => f.title === field.title && f.value !== undefined);
    if (!old) return;
    field.value = old.value;
    field.dummyValue = old.dummyValue;
  });
}

// ─── Dummy data ──────────────────────────────────────────────────────────────
const isEmpty = (value) =>
  value === undefined || value === "" || (Array.isArray(value) && value.length === 0);

// A value stays "dummy" until the user changes it. A question with a single
// choice has nothing made up about its answer.
function usesDummy(fields) {
  return fields.some(
    (f) =>
      f.dummyValue !== undefined &&
      !isEmpty(f.value) &&
      !(f.options?.length === 1),
  );
}

// Fills empty and dummy answers; returns the titles it could not fill
function fillDummyData(fields) {
  const skipped = [];
  fields.forEach((field) => {
    if (!isEmpty(field.value) && field.dummyValue === undefined) return;
    const value = generateDummyAnswer(field);
    if (value === null) {
      skipped.push(field.title);
      return;
    }
    field.value = value;
    field.dummyValue = value;
  });
  return skipped;
}

function reportDummy(skipped) {
  const note = skipped.length ? ` Skipped (not supported): ${skipped.join(", ")}.` : "";
  showAlert(`Dummy data added. Check the answers before saving.${note}`);
}

// ─── Manual entry ─────────────────────────────────────────────────────────────
function newManualField(number) {
  return { title: `Question ${number}`, type: "text", options: [], manual: true };
}

function manualEntry() {
  if (!$("form-url").value.trim()) {
    showAlert("Enter the form link first.", "error");
    return;
  }
  if (!extractedFields.some((f) => f.manual)) {
    extractedFields = [1, 2, 3].map(newManualField);
  }
  renderFieldInputs();
  goToStep(2);
}

// ─── Render fields ────────────────────────────────────────────────────────────
function renderFieldInputs() {
  const container = $("fields-container");
  container.innerHTML = "";

  extractedFields.forEach((field, idx) => {
    const item = document.createElement("div");
    item.className = "question";

    const titleHTML = field.manual
      ? `<input type="text" class="field title-edit" value="${esc(field.title)}"
           aria-label="Question text" placeholder="Exact question text from the form"/>`
      : `<div class="question-title">${esc(field.title)}${field.required ? '<span class="required">*</span>' : ""}<small>${esc(field.type)}${field.page ? ` · page ${esc(field.page)}` : ""}</small></div>`;

    const label = `aria-label="Answer for ${esc(field.title)}"`;
    let inputHTML;
    if (field.type === "radio" || field.type === "dropdown") {
      if (!field.options.includes(field.value)) delete field.value;
      inputHTML = `<select class="field answer" ${label}>
        <option value="">— Select —</option>
        ${field.options.map((o) => `<option value="${esc(o)}"${o === field.value ? " selected" : ""}>${esc(o)}</option>`).join("")}
      </select>`;
    } else if (field.type === "checkbox") {
      const chosen = [].concat(field.value || []);
      inputHTML = field.options.map((o) => `
        <label class="check">
          <input type="checkbox" class="answer" value="${esc(o)}"${chosen.includes(o) ? " checked" : ""}/> ${esc(o)}
        </label>`).join("");
    } else if (field.type === "textarea") {
      inputHTML = `<textarea class="field answer" ${label} placeholder="Your answer…">${esc(field.value)}</textarea>`;
    } else if (field.type === "unsupported") {
      inputHTML = `<p class="help">FormBot cannot fill this item.</p>`;
    } else if (field.type === "file") {
      inputHTML = `<p class="help">File upload: FormBot fills the rest and stops here so you can attach the file.</p>`;
    } else if (DATE_PARTS[field.type]) {
      inputHTML = renderDateParts(field);
    } else {
      inputHTML = `<input type="text" class="field answer" ${label}
        value="${esc(field.value)}" placeholder="Your answer…"/>`;
    }

    item.innerHTML = titleHTML + inputHTML;

    item.querySelector(".title-edit")?.addEventListener("input", (e) => {
      field.title = e.target.value.trim();
      saveDraft();
    });
    if (DATE_PARTS[field.type]) setupDateParts(item, field);
    item.querySelectorAll(".answer").forEach((el) => {
      const update = () => {
        field.value =
          field.type === "checkbox"
            ? [...item.querySelectorAll(".answer:checked")].map((c) => c.value)
            : el.value;
        delete field.dummyValue; // the user's own answer now
        saveDraft();
      };
      el.addEventListener("input", update);
      el.addEventListener("change", update);
    });

    container.appendChild(item);
  });

  if (extractedFields.some((f) => f.manual)) {
    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.className = "btn btn-block";
    addBtn.textContent = "+ Add Question";
    addBtn.addEventListener("click", () => {
      extractedFields.push(newManualField(extractedFields.length + 1));
      renderFieldInputs();
      saveDraft();
    });
    container.appendChild(addBtn);
  }
}

// ─── Date and time questions ─────────────────────────────────────────────────
// Saved as "YYYY-MM-DD", "HH:MM" or "YYYY-MM-DDTHH:MM". "@today" and "@now" are
// replaced with the real date or time when the form is filled.
const DATE_PARTS = { date: ["date"], time: ["time"], datetime: ["date", "time"] };
const DYNAMIC = {
  date: { token: "@today", label: "Use today's date" },
  time: { token: "@now", label: "Use the current time" },
};

function renderDateParts(field) {
  const values = String(field.value || "").split("T");
  return DATE_PARTS[field.type]
    .map((part, i) => {
      const { token, label } = DYNAMIC[part];
      const dynamic = values[i] === token;
      return `<div class="date-part">
        <input type="${part}" class="field part" aria-label="${part} for ${esc(field.title)}"
          value="${dynamic ? "" : esc(values[i])}"${dynamic ? " disabled" : ""}/>
        <label class="check"><input type="checkbox" class="dynamic" data-token="${token}"${dynamic ? " checked" : ""}/> ${label}</label>
      </div>`;
    })
    .join("");
}

function setupDateParts(item, field) {
  const update = () => {
    const values = [...item.querySelectorAll(".date-part")].map((row) => {
      const input = row.querySelector(".part");
      const box = row.querySelector(".dynamic");
      input.disabled = box.checked;
      return box.checked ? box.dataset.token : input.value;
    });
    field.value = values.some(Boolean) ? values.join("T") : "";
    delete field.dummyValue;
    saveDraft();
  };
  item.querySelectorAll(".part, .dynamic").forEach((el) => {
    el.addEventListener("input", update);
    el.addEventListener("change", update);
  });
}

// Answers keyed by question title, the format content.js fills from
function collectAnswers() {
  const answers = {};
  extractedFields.forEach(({ title, type, value }) => {
    if (!title || isEmpty(value)) return;
    // Both halves are needed for a combined date and time
    if (type === "datetime" && !/^[^T]+T[^T]+$/.test(value)) return;
    const clean = Array.isArray(value) ? value : value.trim();
    if (!isEmpty(clean)) answers[title] = clean;
  });
  return answers;
}

// ─── Save form ────────────────────────────────────────────────────────────────
async function saveForm() {
  const url = $("form-url").value.trim();
  const name = $("form-name").value.trim() || "Untitled Form";

  if (!isFormUrl(url)) {
    goToStep(1);
    showAlert("Enter a valid Google Forms link.", "error");
    return;
  }

  const answers = collectAnswers();
  if (Object.keys(answers).length === 0) {
    goToStep(2);
    showAlert("Fill in at least one answer before saving.", "error");
    return;
  }

  const dummy = usesDummy(extractedFields);
  const repeat = $("schedule-repeat").value || "daily";

  if (scheduleEnabled && !dummy && repeat === "weekly" && selectedDays.length === 0) {
    showAlert("Choose at least one day for the weekly schedule.", "error");
    return;
  }

  // Time and days are kept while paused so they can be switched back on
  const schedule = {
    enabled: scheduleEnabled && !dummy,
    time: $("schedule-time").value || "09:00",
    repeat,
    days: selectedDays,
  };

  const forms = await getForms();
  const formId = editingId && forms[editingId] ? editingId : `form_${Date.now()}`;
  forms[formId] = {
    id: formId,
    url,
    name,
    answers,
    fields: extractedFields,
    autoSubmit: autoSubmit && !dummy,
    usesDummy: dummy,
    schedule,
  };
  await chrome.storage.local.set({ forms });
  await clearStatus(formId);

  await chrome.runtime.sendMessage(
    schedule.enabled
      ? { action: "SCHEDULE_FORM", formId, schedule }
      : { action: "CANCEL_SCHEDULE", formId },
  );

  await resetWizard();
  await renderFormsList();
  showTab("home");
}

// ─── Edit ─────────────────────────────────────────────────────────────────────
// refresh: read the questions again because the form has changed
async function editForm(id, { refresh = false } = {}) {
  const form = (await getForms())[id];
  if (!form) return;

  const { [DRAFT_KEY]: draft } = await chrome.storage.local.get(DRAFT_KEY);
  if (draft?.editingId === id && !refresh) {
    showTab("add");
    return;
  }
  if (
    (draft?.fields?.length || draft?.editingId) &&
    !(await askConfirm("Discard the unsaved form you were working on?", "Discard"))
  ) {
    return;
  }

  const state = {
    editingId: id,
    step: 2,
    url: form.url,
    name: form.name,
    fields: form.fields && !refresh ? structuredClone(form.fields) : null,
    autoSubmit: form.autoSubmit,
    scheduleEnabled: form.schedule?.enabled,
    days: form.schedule?.days,
    time: form.schedule?.time,
    repeat: form.schedule?.repeat,
  };

  showTab("add");

  // Also needed for forms saved by older versions, which have no question list
  let warning = "";
  if (!state.fields) {
    fillWizard({ ...state, step: 1 });
    setLoading(true);
    showAlert("Reading the form's questions…");
    const saved = Object.entries(form.answers || {}).map(([title, value]) => {
      const old = form.fields?.find((f) => f.title === title);
      return { title, value, type: "text", options: [], manual: true, dummyValue: old?.dummyValue };
    });
    try {
      const fields = await loadFields(form.url);
      keepAnswers(fields, saved);
      const missing = saved.filter((s) => !fields.some((f) => f.title === s.title));
      if (refresh) {
        // Renamed or removed questions: list the old answers so they can be reused
        state.fields = fields;
        if (missing.length) {
          warning = `These saved answers no longer match a question: ${missing
            .map((m) => `${m.title}: ${[].concat(m.value).join(", ")}`)
            .join("; ")}. Fill in the new questions and save.`;
        }
      } else {
        state.fields = [...fields, ...missing];
      }
    } catch (err) {
      state.fields = form.fields ? structuredClone(form.fields) : saved;
      warning = `${err.message} Showing your saved answers instead.`;
    } finally {
      setLoading(false);
    }
    // The user may have cancelled while the form was loading
    if (editingId !== id) return;
  }

  fillWizard(state);
  if (warning) showAlert(warning, "error");
}

// ─── Forms list ───────────────────────────────────────────────────────────────
async function getForms() {
  const { forms = {} } = await chrome.storage.local.get("forms");
  return forms;
}

async function getStatuses() {
  const { [STATUS_KEY]: all = {} } = await chrome.storage.local.get(STATUS_KEY);
  return all;
}

async function clearStatus(id) {
  const all = await getStatuses();
  delete all[id];
  await chrome.storage.local.set({ [STATUS_KEY]: all });
}

function formatWhen(timestamp) {
  const date = new Date(timestamp);
  const startOfDay = (d) => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.round((startOfDay(date) - startOfDay(Date.now())) / 86400000);
  const day =
    { "-1": "Yesterday", 0: "Today", 1: "Tomorrow" }[days] ||
    date.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
}

let renderCount = 0;

async function renderFormsList() {
  const render = ++renderCount;
  const list = Object.values(await getForms());
  const statuses = await getStatuses();
  const nextRuns = {};
  for (const f of list) {
    if (f.schedule?.enabled) {
      nextRuns[f.id] = (await chrome.alarms.get(`formbot_${f.id}`))?.scheduledTime;
    }
  }
  if (render !== renderCount) return; // a newer render has started
  const container = $("forms-list");
  $("form-count").textContent = `${list.length} form${list.length !== 1 ? "s" : ""}`;

  if (list.length === 0) {
    container.innerHTML = `
      <div class="empty">
        <p>No forms saved yet.<br/>Add a Google Form to get started.</p>
        <button type="button" class="btn btn-primary" id="btn-first-form">+ Add your first form</button>
      </div>`;
    $("btn-first-form").addEventListener("click", () => showTab("add"));
    return;
  }

  container.innerHTML = list
    .map((f) => renderFormCard(f, statuses[f.id], nextRuns[f.id]))
    .join("");
  list.forEach((f) => {
    $(`fill-${f.id}`).addEventListener("click", () => fillFormNow(f));
    $(`edit-${f.id}`).addEventListener("click", () => editForm(f.id));
    $(`delete-${f.id}`).addEventListener("click", () => deleteForm(f.id));
    $(`toggle-sched-${f.id}`)?.addEventListener("click", () => toggleSchedule(f.id));
    $(`review-${f.id}`)?.addEventListener("click", () => editForm(f.id, { refresh: true }));
  });
}

const STATUS_ICONS = { submitted: "✓", filled: "✓", incomplete: "!", unconfirmed: "?", failed: "✕", missed: "!" };

function renderStatus(f, status, nextRun) {
  const lines = [];
  if (nextRun) lines.push(`<div>Next: ${esc(formatWhen(nextRun))}</div>`);
  if (status) {
    const bad = !["submitted", "filled"].includes(status.type);
    lines.push(`<div class="${bad ? "bad" : ""}">Last: ${STATUS_ICONS[status.type] || ""} ${esc(status.text)} · ${esc(formatWhen(status.at))}</div>`);
    const changes = [
      status.missing?.length ? `Not found: ${status.missing.join(", ")}` : "",
      status.added?.length ? `New: ${status.added.join(", ")}` : "",
    ].filter(Boolean);
    if (changes.length) {
      lines.push(`<div class="changed"><strong>This form has changed.</strong> ${esc(changes.join(". "))}
        <button type="button" class="btn" id="review-${f.id}">Review changes</button></div>`);
    }
  }
  return lines.length ? `<div class="status">${lines.join("")}</div>` : "";
}

function renderFormCard(f, status, nextRun) {
  const chip = (text, active) => `<span class="chip${active ? " chip-active" : ""}">${esc(text)}</span>`;
  const { enabled, time, repeat, days } = f.schedule || {};
  const when = repeat === "weekly" && days?.length ? days.join(", ") : repeat;
  const answerCount = Object.keys(f.answers || {}).length;

  return `
    <div class="card">
      <div class="card-title">${esc(f.name)}</div>
      <div class="card-url" title="${esc(f.url)}">${esc(f.url)}</div>
      <div class="chips">
        ${f.usesDummy ? chip("Dummy data", true) : ""}
        ${enabled ? chip(`${time} · ${when}`, true) : chip("No schedule")}
        ${f.autoSubmit ? chip("Auto Submit", true) : chip("Manual submit")}
        ${chip(`${answerCount} answer${answerCount !== 1 ? "s" : ""}`)}
      </div>
      ${renderStatus(f, status, nextRun)}
      <div class="row">
        <button type="button" class="btn btn-primary grow" id="fill-${f.id}">▶ Fill Now</button>
        <button type="button" class="btn" id="edit-${f.id}">Edit</button>
        ${f.usesDummy ? "" : `<button type="button" class="btn" id="toggle-sched-${f.id}">${enabled ? "Pause" : "Schedule"}</button>`}
        <button type="button" class="btn btn-danger" id="delete-${f.id}" title="Delete form" aria-label="Delete form">🗑</button>
      </div>
    </div>`;
}

async function fillFormNow(form) {
  await chrome.runtime.sendMessage({ action: "FILL_NOW", form });
  window.close();
}

async function deleteForm(id) {
  if (!(await askConfirm("Delete this saved form?", "Delete"))) return;
  const forms = await getForms();
  delete forms[id];
  await chrome.storage.local.set({ forms });
  chrome.runtime.sendMessage({ action: "CANCEL_SCHEDULE", formId: id });
  await clearStatus(id);
  if (editingId === id) await resetWizard();
  await renderFormsList();
}

async function toggleSchedule(id) {
  const forms = await getForms();
  const f = forms[id];
  if (!f || f.usesDummy) return;

  if (f.schedule?.enabled) {
    f.schedule.enabled = false;
    await chrome.runtime.sendMessage({ action: "CANCEL_SCHEDULE", formId: id });
  } else if (f.schedule?.time) {
    f.schedule.enabled = true;
    await chrome.runtime.sendMessage({ action: "SCHEDULE_FORM", formId: id, schedule: f.schedule });
  } else {
    // Never scheduled: let the user choose a time
    await editForm(id);
    if (editingId === id) goToStep(3);
    return;
  }
  await chrome.storage.local.set({ forms });
  await renderFormsList();
}

async function clearAllForms() {
  if (!(await askConfirm("Delete ALL saved forms? This cannot be undone.", "Delete all"))) return;
  await chrome.storage.local.set({ forms: {}, [STATUS_KEY]: {} });
  await chrome.alarms.clearAll();
  await resetWizard();
  await renderFormsList();
  showTab("home");
}

// ─── Add the form on the current tab ─────────────────────────────────────────
// The address of a tab is only visible to FormBot on Google Forms pages
async function getCurrentFormTab() {
  const [tab] = (await chrome.tabs.query?.({ active: true, currentWindow: true })) || [];
  if (!tab?.url || !isFormUrl(tab.url) || !new URL(tab.url).pathname.endsWith("/viewform")) {
    return null;
  }
  const { origin, pathname } = new URL(tab.url);
  return { url: origin + pathname, title: (tab.title || "").replace(/ - Google Forms$/, "") };
}

async function showAddTabButton() {
  $("btn-add-tab").hidden = !(await getCurrentFormTab());
}

async function addCurrentTab() {
  const current = await getCurrentFormTab();
  if (!current) return;

  if (
    (extractedFields.length || editingId) &&
    !(await askConfirm("Discard the unsaved form you were working on?", "Discard"))
  ) {
    return;
  }
  await resetWizard();
  $("form-url").value = current.url;
  $("form-name").value = current.title;
  showTab("add");
  await loadIntoWizard(false);
}

// ─── Export and import ───────────────────────────────────────────────────────
function showTransferMessage(message, type = "info") {
  const el = $("transfer-alert");
  el.className = `alert alert-${type}`;
  el.textContent = message;
  el.hidden = false;
}

async function exportForms() {
  const forms = await getForms();
  const count = Object.keys(forms).length;
  if (!count) {
    showTransferMessage("There are no saved forms to export.", "error");
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([buildExport(forms)], { type: "application/json" }));
  link.download = "formbot-forms.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  showTransferMessage(`Exported ${count} form${count !== 1 ? "s" : ""}. The file contains your answers, so keep it private.`);
}

async function importForms(event) {
  const file = event.target.files[0];
  event.target.value = ""; // allow the same file to be chosen again
  if (!file) return;

  try {
    if (file.size > 2_000_000) throw new Error("That file is too large to be a FormBot export.");
    const imported = parseImport(await file.text(), isFormUrl);
    const forms = await getForms();
    const key = (f) => JSON.stringify([f.url, f.name, f.answers]);
    const existing = new Set(Object.values(forms).map(key));

    let added = 0;
    imported.forEach((form) => {
      if (existing.has(key(form))) return;
      existing.add(key(form));
      const id = `form_${Date.now()}_${added++}`;
      forms[id] = { id, ...form };
    });

    await chrome.storage.local.set({ forms });
    await renderFormsList();
    showTransferMessage(
      added
        ? `Imported ${added} form${added !== 1 ? "s" : ""}. Schedules are paused and Auto Submit is off; check each form before turning them on.`
        : "No new forms were found in that file.",
    );
  } catch (err) {
    showTransferMessage(err.message, "error");
  }
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
