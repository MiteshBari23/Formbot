// transfer.js - export and import of saved forms
// An imported file is untrusted: only known properties with valid values are kept.

const EXPORT_APP = "FormBot";
const FIELD_TYPES = ["text", "textarea", "radio", "checkbox", "dropdown", "date", "time", "datetime", "unsupported", "file"];
const WEEK_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function buildExport(forms) {
  return JSON.stringify({ app: EXPORT_APP, format: 1, forms: Object.values(forms) }, null, 2);
}

const isText = (v) => typeof v === "string";
const isAnswer = (v) => isText(v) || (Array.isArray(v) && v.every(isText));

function cleanField(raw) {
  if (!raw || !isText(raw.title) || !FIELD_TYPES.includes(raw.type)) return null;
  const field = {
    title: raw.title,
    type: raw.type,
    options: Array.isArray(raw.options) ? raw.options.filter(isText) : [],
  };
  if (isAnswer(raw.value)) field.value = raw.value;
  if (isAnswer(raw.dummyValue)) field.dummyValue = raw.dummyValue;
  if (raw.manual === true) field.manual = true;
  if (raw.required === true) field.required = true;
  if (Number.isInteger(raw.page) && raw.page > 0) field.page = raw.page;
  return field;
}

// Returns a safe copy of one form, or null. Schedules arrive paused and Auto
// Submit off, so nothing is sent until the user has checked the form.
function cleanForm(raw, isFormUrl) {
  if (!raw || !isText(raw.url) || !isFormUrl(raw.url)) return null;

  const answers = Object.fromEntries(
    Object.entries(raw.answers || {}).filter(([, value]) => isAnswer(value)),
  );
  if (Object.keys(answers).length === 0) return null;

  const schedule = raw.schedule || {};
  const form = {
    url: raw.url,
    name: (isText(raw.name) && raw.name) || "Untitled Form",
    answers,
    autoSubmit: false,
    usesDummy: raw.usesDummy === true,
    schedule: { enabled: false },
  };
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(schedule.time)) {
    form.schedule = {
      enabled: false,
      time: schedule.time,
      repeat: ["daily", "weekly", "once"].includes(schedule.repeat) ? schedule.repeat : "daily",
      days: Array.isArray(schedule.days) ? schedule.days.filter((d) => WEEK_DAYS.includes(d)) : [],
    };
  }
  if (Array.isArray(raw.fields)) form.fields = raw.fields.map(cleanField).filter(Boolean);
  return form;
}

// Throws an Error with a message for the user if the file is not usable
function parseImport(text, isFormUrl) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("That file is not a FormBot export.");
  }
  if (data?.app !== EXPORT_APP || !Array.isArray(data.forms)) {
    throw new Error("That file is not a FormBot export.");
  }
  return data.forms.map((f) => cleanForm(f, isFormUrl)).filter(Boolean);
}

if (typeof module !== "undefined") module.exports = { buildExport, parseImport };
