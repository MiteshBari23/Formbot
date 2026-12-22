// content.js - Injected into Google Forms pages

(function () {
  let isReloading = false; // true once the page is about to be replaced
  let nextBlocked = false; // true when "Next" was clicked but the page stayed

  const ITEM_SELECTOR = '[role="listitem"], .freebirdFormviewerViewItemsItemItem';

  // ─── Listen for messages from popup / background ───────────────────────────
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === "EXTRACT_FIELDS") {
      sendResponse({ fields: extractFormFields() });
    }

    // Fills the questions of the page on screen; the background moves between pages
    if (msg.action === "FILL_PAGE") {
      fillPage(msg.answers, msg.knownTitles).then(sendResponse);
      return true; // keep channel open for async
    }

    if (msg.action === "NEXT_PAGE") {
      sendResponse({ ok: goToNextPage() });
    }

    if (msg.action === "SUBMIT") {
      const button = findSubmitButton();
      // Delayed so the response reaches the background before the page changes
      if (button) setTimeout(() => button.click(), 800);
      sendResponse({ ok: Boolean(button) });
    }

    if (msg.action === "SHOW_OVERLAY") {
      showFillOverlay(msg.filled, msg.total, msg.changed, msg.notes || []);
      sendResponse({ ok: true });
    }

    if (msg.action === "PING") {
      sendResponse({ ok: !isReloading, blocked: nextBlocked });
    }

    if (msg.action === "GET_PREFILL_URL") {
      const url = getPrefillUrl(msg.answers || {});
      isReloading = Boolean(url);
      sendResponse({ url });
    }

    if (msg.action === "GET_STATUS") {
      sendResponse({
        questions: document.querySelectorAll('[role="listitem"]').length,
      });
    }
  });

  // ─── Question titles ──────────────────────────────────────────────────────
  function titleOf(container) {
    const titleEl =
      container.querySelector('[role="heading"]') ||
      container.querySelector(".freebirdFormviewerViewItemsItemItemTitle") ||
      container.querySelector(".M7eMe");
    return titleEl?.innerText.trim() || "";
  }

  // Titles read from the page and from the form data can differ in spacing or
  // a trailing "*", so they are compared in this form
  const normTitle = (s) =>
    String(s ?? "").replace(/\s+/g, " ").replace(/\s*\*$/, "").trim();

  // Returns a function giving the saved answer key for a question title
  function answerLookup(answers) {
    const byNorm = new Map();
    Object.keys(answers || {}).forEach((key) => byNorm.set(normTitle(key), key));
    return (title) =>
      Object.prototype.hasOwnProperty.call(answers || {}, title)
        ? title
        : byNorm.get(normTitle(title));
  }

  function isRequired(container) {
    return (
      container.querySelector('[aria-required="true"]') !== null ||
      container.querySelector(".freebirdFormviewerViewItemsItemRequiredAsterisk") !== null
    );
  }

  // ─── Every page of the form, from the data Google embeds in the page ──────
  // The page shows one section at a time, but FB_PUBLIC_LOAD_DATA_ lists all
  // questions. Item: [id, title, description, type, [[entryId, options, required, …]]]
  const LOAD_TYPES = {
    0: "text", 1: "textarea", 2: "radio", 3: "dropdown", 4: "checkbox",
    5: "radio", 7: "unsupported", 9: "date", 10: "time", 13: "file",
  };
  const PAGE_BREAK = 8;

  function readLoadData() {
    for (const script of document.scripts) {
      const text = script.textContent;
      const at = text.indexOf("FB_PUBLIC_LOAD_DATA_");
      if (at === -1) continue;
      try {
        return JSON.parse(text.slice(text.indexOf("[", at), text.lastIndexOf("]") + 1));
      } catch {
        return null;
      }
    }
    return null;
  }

  // Array of pages, each an array of questions; null when the data is missing
  function readFormPages() {
    const items = readLoadData()?.[1]?.[1];
    if (!Array.isArray(items)) return null;

    const pages = [[]];
    for (const item of items) {
      if (!Array.isArray(item)) continue;
      if (item[3] === PAGE_BREAK) {
        pages.push([]);
        continue;
      }
      let type = LOAD_TYPES[item[3]];
      const title = typeof item[1] === "string" ? item[1].trim() : "";
      if (!type || !title) continue; // descriptions, images and videos

      const entry = item[4]?.[0] || [];
      if (type === "date" && entry[7]?.[0]) type = "datetime"; // [includeTime, includeYear]
      const options = ["radio", "dropdown", "checkbox"].includes(type)
        ? (entry[1] || []).map((o) => o?.[0]).filter((l) => typeof l === "string" && l)
        : [];

      pages[pages.length - 1].push({
        title,
        type,
        options,
        required: entry[2] === 1,
        entryId: entry[0],
      });
    }
    return pages;
  }

  // ─── Extract all question fields of the form ──────────────────────────────
  // The page on screen is read from the page itself; the other pages of a
  // multi-page form come from the embedded form data.
  function extractFormFields() {
    const onPage = extractPageFields();
    const pages = readFormPages();
    if (!pages || pages.length < 2) return onPage;

    const here = new Set(onPage.map((f) => normTitle(f.title)));
    const current = pages.findIndex((page) =>
      page.some((q) => here.has(normTitle(q.title))),
    );
    // The data does not match what is on screen: trust the screen
    if (current === -1 && onPage.length > 0) return onPage;

    const fields = [];
    pages.forEach((page, i) => {
      const source = i === current ? onPage : page;
      source.forEach(({ title, type, options, required }) =>
        fields.push({ title, type, options, required, page: i + 1 }),
      );
    });
    return fields.map((f, idx) => ({ id: `field_${idx}`, ...f }));
  }

  // ─── Extract the question fields of the page on screen ────────────────────
  function extractPageFields() {
    const fields = [];

    // Google Forms renders questions inside [data-params] divs or role="listitem"
    const questionContainers = document.querySelectorAll(ITEM_SELECTOR);

    questionContainers.forEach((container, idx) => {
      const title = titleOf(container);
      if (!title) return;

      // Detect field type
      const textarea = container.querySelector("textarea");
      const radios = container.querySelectorAll('[role="radio"]');
      const checkboxes = container.querySelectorAll('[role="checkbox"]');
      const dropdowns = container.querySelectorAll('[role="option"]');
      const dateInput = container.querySelector('input[type="date"]');
      const time = getTimeInputs(container);
      // Grids have one radio group per row
      const isGrid = container.querySelectorAll('[role="radiogroup"]').length > 1;
      const textInput = container.querySelector(
        'input[type="text"], input[type="email"], input[type="number"], input[type="url"]',
      );

      let type = "text";
      let options = [];

      if (readQuestionData(container)?.type === 13) {
        type = "file"; // file upload: the user attaches the file
      } else if (isGrid) {
        type = "unsupported";
      } else if (radios.length > 0) {
        type = "radio";
        radios.forEach((r) => {
          const label =
            r.getAttribute("aria-label") ||
            r.closest("[data-value]")?.getAttribute("data-value") ||
            "";
          if (label) options.push(label);
        });
      } else if (checkboxes.length > 0) {
        type = "checkbox";
        checkboxes.forEach((c) => {
          const label = c.getAttribute("aria-label") || "";
          if (label) options.push(label);
        });
      } else if (dateInput) {
        type = time ? "datetime" : "date";
      } else if (time) {
        type = "time";
      } else if (dropdowns.length > 0) {
        type = "dropdown";
        dropdowns.forEach((d) => {
          const label =
            d.getAttribute("data-value") || d.innerText?.trim() || "";
          if (label && label !== "Choose") options.push(label);
        });
      } else if (textarea) {
        type = "textarea";
      } else if (!textInput) {
        type = "unsupported"; // section text, file upload and similar
      }

      fields.push({ id: `field_${idx}`, title, type, options, required: isRequired(container) });
    });

    return fields;
  }

  // ─── Dropdowns are filled through a pre-filled link ───────────────────────
  // Their menus do not respond reliably to simulated clicks, but Google Forms
  // selects the value itself when it is passed as entry.<id>=<value>.
  // Dropdowns on later pages are included too: the values carry across pages.
  // Returns that link, or null when no dropdown needs filling.
  function getPrefillUrl(answers) {
    const url = new URL(location.href);
    const keyFor = answerLookup(answers);
    let needed = false;

    const add = (entryId, answer) => {
      const param = `entry.${entryId}`;
      if (entryId == null || url.searchParams.get(param) === answer) return;
      url.searchParams.set(param, answer);
      needed = true;
    };

    // Dropdowns on screen, skipping those already showing the answer
    const onScreen = new Set();
    document.querySelectorAll('[role="listitem"]').forEach((container) => {
      const title = titleOf(container);
      const key = title ? keyFor(title) : undefined;
      if (key === undefined) return;

      const question = readQuestionData(container);
      if (question?.type !== 3) return; // 3 = dropdown
      onScreen.add(normTitle(title));

      const answer = answers[key];
      const options = [...container.querySelectorAll('[role="option"]')].filter(
        (o) => o.getAttribute("data-value") === answer,
      );
      if (!options.length) return;
      if (options.some((o) => o.getAttribute("aria-selected") === "true")) return;
      add(question.entryId, answer);
    });

    // Dropdowns on the other pages
    (readFormPages() || []).flat().forEach((q) => {
      if (q.type !== "dropdown" || onScreen.has(normTitle(q.title))) return;
      const key = keyFor(q.title);
      if (key === undefined || !q.options.includes(answers[key])) return;
      add(q.entryId, answers[key]);
    });

    if (!needed) return null;
    url.searchParams.set("usp", "pp_url");
    return url.href;
  }

  // data-params looks like: %.@.[questionId,"title",description,type,[[entryId,…
  function readQuestionData(container) {
    const raw = container.querySelector("[data-params]")?.getAttribute("data-params");
    if (!raw) return null;
    try {
      const [question] = JSON.parse(raw.replace("%.@.", "["));
      return { type: question[3], entryId: question[4][0][0] };
    } catch {
      return null;
    }
  }

  // ─── Fill the form with stored answers ────────────────────────────────────
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  // Fills the page on screen. Results use the saved answer keys, so the
  // background can add up the pages.
  async function fillPage(answers, knownTitles) {
    const keyFor = answerLookup(answers);
    const known = knownTitles ? new Set(knownTitles.map(normTitle)) : null;

    // Compare the page with the saved form before anything is changed
    const pageFields = extractPageFields();
    const added = known
      ? pageFields
          .filter((f) => f.type !== "unsupported" && f.type !== "file")
          .filter((f) => !known.has(normTitle(f.title)))
          .map((f) => f.title)
      : [];

    const succeeded = new Set();
    const failed = new Set();
    const files = []; // required file uploads, which the user must attach

    // One question at a time: opening a dropdown must not overlap other clicks
    for (const container of document.querySelectorAll(ITEM_SELECTOR)) {
      const title = titleOf(container);
      if (!title) continue;

      if (readQuestionData(container)?.type === 13) {
        if (isRequired(container)) files.push(title);
        continue;
      }

      const key = keyFor(title);
      if (key === undefined) continue;

      let ok = false;
      try {
        ok = await fillQuestion(container, answers[key]);
      } catch (err) {
        console.error("FormBot could not fill:", title, err);
      }
      (ok ? succeeded : failed).add(key);
    }
    failed.forEach((key) => succeeded.delete(key));

    // Saved answers whose question is no longer anywhere in the form, so that
    // questions on pages skipped by branching are not taken for removed ones
    const pages = readFormPages();
    let notInForm = null;
    if (pages) {
      const inForm = new Set(pages.flat().map((q) => normTitle(q.title)));
      notInForm = Object.keys(answers || {}).filter(
        (key) => !inForm.has(normTitle(key)) && !succeeded.has(key) && !failed.has(key),
      );
    }

    return {
      succeeded: [...succeeded],
      failed: [...failed],
      added,
      files,
      notInForm,
      hasNext: Boolean(findNextButton()),
      hasSubmit: Boolean(findSubmitButton()),
    };
  }

  // ─── Moving to the next page ──────────────────────────────────────────────
  // "Next" usually loads a new page, which brings a fresh copy of this script.
  // If this page is still here a few seconds later, either the form moved on in
  // place or it refused (an unanswered required question): PING tells which.
  function pageSignature() {
    return [...document.querySelectorAll(ITEM_SELECTOR)].map(titleOf).join("\n");
  }

  function goToNextPage() {
    const button = findNextButton();
    if (!button) return false;

    const before = pageSignature();
    isReloading = true;
    nextBlocked = false;
    setTimeout(() => button.click(), 300);

    (async () => {
      for (let i = 0; i < 30; i++) {
        await sleep(200);
        if (pageSignature() !== before) {
          await sleep(1000); // let the new questions finish rendering
          isReloading = false;
          return;
        }
      }
      nextBlocked = true;
      isReloading = false;
    })();
    return true;
  }

  // Returns true only if the answer is now in the form
  async function fillQuestion(container, answer) {
    const radios = [...container.querySelectorAll('[role="radio"]')];
    const checkboxes = [...container.querySelectorAll('[role="checkbox"]')];
    const dateInput = container.querySelector('input[type="date"]');
    const time = getTimeInputs(container);
    const listbox = container.querySelector('[role="listbox"]');

    if (radios.length > 0) {
      const radio = radios.find((r) => r.getAttribute("aria-label") === answer);
      if (!radio) return false;
      radio.click();
      return true;
    }

    if (checkboxes.length > 0) {
      const selected = Array.isArray(answer) ? answer : [answer];
      let matched = 0;
      checkboxes.forEach((cb) => {
        if (!selected.includes(cb.getAttribute("aria-label"))) return;
        if (cb.getAttribute("aria-checked") !== "true") cb.click();
        matched++;
      });
      return matched === selected.length;
    }

    if (dateInput || time) {
      // Saved as "YYYY-MM-DD", "HH:MM" or "YYYY-MM-DDTHH:MM"
      const value = resolveDynamic(String(answer));
      if (dateInput) {
        const date = value.match(/\d{4}-\d{2}-\d{2}/)?.[0];
        if (!date || !setValue(dateInput, date)) return false;
      }
      return time ? fillTime(time, value, listbox) : true;
    }

    if (listbox) return selectOption(listbox, container, answer);

    const el =
      container.querySelector("textarea") ||
      container.querySelector(
        'input[type="text"], input[type="email"], input[type="number"], input[type="url"]',
      );
    return el ? setValue(el, answer) : false;
  }

  // "@today" and "@now" stand for the date and time at the moment of filling
  function resolveDynamic(value, now = new Date()) {
    const pad = (n) => String(n).padStart(2, "0");
    return value
      .replace("@today", `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`)
      .replace("@now", `${pad(now.getHours())}:${pad(now.getMinutes())}`);
  }

  function setValue(el, value) {
    el.focus();
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur();
    return el.value !== "";
  }

  // Google Forms renders time questions as separate Hour and Minute inputs
  function getTimeInputs(container) {
    const inputs = [...container.querySelectorAll("input")];
    const byLabel = (re) =>
      inputs.find((i) => re.test(i.getAttribute("aria-label") || ""));
    const hour = byLabel(/^hour$/i);
    const minute = byLabel(/^minute$/i);
    return hour && minute ? { hour, minute } : null;
  }

  async function fillTime({ hour, minute }, value, listbox) {
    const match = value.match(/(\d{1,2}):(\d{2})\s*([ap]m)?$/i);
    if (!match) return false;

    let hours = Number(match[1]);
    const suffix = match[3]?.toUpperCase();
    if (suffix) hours = (hours % 12) + (suffix === "PM" ? 12 : 0);

    // A listbox here is the AM/PM picker of a 12-hour form
    if (listbox) {
      const period = hours >= 12 ? "PM" : "AM";
      if (!(await selectOption(listbox, listbox.parentElement, period))) return false;
      hours = hours % 12 || 12;
    }

    const hourSet = setValue(hour, String(hours).padStart(2, "0"));
    const minuteSet = setValue(minute, match[2]);
    return hourSet && minuteSet;
  }

  async function selectOption(listbox, scope, answer) {
    const matches = (o) =>
      (o.getAttribute("data-value") ?? o.textContent.trim()) === answer;
    const isSelected = () =>
      [...scope.querySelectorAll('[role="listbox"] [role="option"][aria-selected="true"]')]
        .some(matches);
    // An option can be clicked only while it is drawn on screen
    const findVisible = (root) =>
      [...root.querySelectorAll('[role="option"]')]
        .filter((o) => matches(o) && o.getClientRects().length > 0)
        .pop();

    // The menu animates and may ignore a first attempt, so try a few times
    for (let attempt = 0; attempt < 3; attempt++) {
      if (isSelected()) return true;

      listbox.scrollIntoView?.({ block: "center" });
      press(listbox.querySelector('[aria-selected="true"]') || listbox);

      const option = await until(() => findVisible(scope) || findVisible(document));
      if (!option) {
        console.warn("FormBot: dropdown did not show the option", answer);
        continue;
      }

      await sleep(300); // let the menu finish opening
      press(option);
      if (await until(isSelected)) return true;
      console.warn("FormBot: dropdown did not accept the option", answer);
    }

    document.body.click(); // close the menu
    return false;
  }

  // Google's menus react to the mouse button events, not only to "click"
  function press(el) {
    const box = el.getBoundingClientRect();
    const init = {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    };
    ["mouseover", "mousedown", "mouseup"].forEach((type) =>
      el.dispatchEvent(new MouseEvent(type, init)),
    );
    el.click();
  }

  // Waits up to two seconds for check() to return something truthy
  async function until(check) {
    for (let i = 0; i < 20; i++) {
      const result = check();
      if (result) return result;
      await sleep(100);
    }
    return null;
  }

  function findSubmitButton() {
    return document.querySelector(
      '[role="button"][jsname="M2UYVd"], .freebirdFormviewerViewNavigationSubmitButton',
    );
  }

  // "Next" on multi-page forms; "Back" sits beside it, so it is matched exactly
  function findNextButton() {
    return (
      document.querySelector('[role="button"][jsname="OCpkoe"]') ||
      document.querySelector(".freebirdFormviewerViewNavigationNextButton") ||
      [...document.querySelectorAll('[role="button"]')].find(
        (b) => b.textContent.trim() === "Next",
      ) ||
      null
    );
  }

  // ─── Overlay UI shown after filling (not auto-submitted) ──────────────────
  // Built with DOM calls: inline <script> and onclick do not run on this page.
  const OVERLAY_COLORS = {
    light: { bg: "#FFFFFF", text: "#1A2C22", accent: "#2D6A4F", onAccent: "#FFFFFF", link: "#1F5C42", button: "#EFEDE5" },
    dark: { bg: "#1B2922", text: "#F0EEE8", accent: "#2D6A4F", onAccent: "#FFFFFF", link: "#8FD8B1", button: "#24372D" },
    contrast: { bg: "#000000", text: "#FFFFFF", accent: "#FFD400", onAccent: "#000000", link: "#FFD400", button: "#000000" },
  };

  async function getOverlayColors() {
    const { theme = "system" } = await chrome.storage.local.get("theme");
    const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    return OVERLAY_COLORS[theme] || OVERLAY_COLORS[dark ? "dark" : "light"];
  }

  async function showFillOverlay(filled, total, changed, notes = []) {
    const colors = await getOverlayColors();
    document.getElementById("formbot-overlay")?.remove();

    const make = (tag, css, text) => {
      const node = document.createElement(tag);
      node.style.cssText = css;
      if (text) node.textContent = text;
      return node;
    };
    const buttonCss =
      "cursor:pointer;border:1px solid " + colors.link + ";border-radius:8px;padding:9px 16px;font-size:13px;font-weight:600;";

    const overlay = make(
      "div",
      "position:fixed;bottom:28px;right:28px;background:" + colors.bg + ";color:" + colors.text + ";border:1.5px solid " + colors.link + ";border-radius:14px;padding:18px 24px;z-index:999999;font-family:'Segoe UI',sans-serif;font-size:14px;box-shadow:0 8px 32px rgba(0,0,0,0.3);display:flex;flex-direction:column;gap:12px;min-width:260px;",
    );
    overlay.id = "formbot-overlay";
    const close = () => overlay.remove();

    const header = make("div", "display:flex;align-items:center;gap:10px;");
    const icon = make("img", "width:22px;height:22px;");
    icon.src = chrome.runtime.getURL("icons/icon48.png");
    icon.alt = "";
    const heading = make("div", "");
    heading.append(
      make("div", "font-weight:700;font-size:15px;color:" + colors.link, "FormBot"),
      make(
        "div",
        "font-size:13px;",
        `${filled} of ${total} answer${total !== 1 ? "s" : ""} filled`,
      ),
    );
    const dismiss = make(
      "button",
      buttonCss + "margin-left:auto;border:none;background:transparent;color:inherit;font-size:18px;padding:2px 6px;",
      "×",
    );
    dismiss.addEventListener("click", close);
    if (changed) {
      heading.append(
        make("div", "font-size:12px;font-weight:600;", "This form has changed. Please review it."),
      );
    }
    notes.forEach((note) =>
      heading.append(make("div", "font-size:12px;max-width:280px;", note)),
    );
    header.append(icon, heading, dismiss);

    const actions = make("div", "display:flex;gap:8px;");
    const submit = make("button", buttonCss + `background:${colors.accent};color:${colors.onAccent};flex:1;`, "✓ Submit Form");
    submit.addEventListener("click", () => {
      findSubmitButton()?.click();
      close();
    });
    const review = make("button", buttonCss + `background:${colors.button};color:${colors.text};flex:1;`, "Review first");
    review.addEventListener("click", close);
    if (findSubmitButton()) actions.append(submit);
    actions.append(review);

    const support = make(
      "a",
      `text-align:center;color:${colors.link};font-size:12px;text-decoration:none;`,
      "☕ Support FormBot",
    );
    support.href = "#";
    support.addEventListener("click", (e) => {
      e.preventDefault();
      chrome.runtime.sendMessage({ action: "OPEN_SUPPORT_LINK" });
    });

    overlay.append(header, actions, support);
    document.body.appendChild(overlay);

    // Auto-dismiss after 30s
    setTimeout(close, 30000);
  }
})();
