// content.js - Injected into Google Forms pages

(function () {
  let isExtracting = false;
  let isReloading = false; // true once the page is about to be replaced

  // ─── Listen for messages from popup / background ───────────────────────────
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.action === "EXTRACT_FIELDS") {
      sendResponse({ fields: extractFormFields() });
    }

    if (msg.action === "FILL_FORM") {
      fillForm(msg.answers, msg.autoSubmit, msg.knownTitles).then(sendResponse);
      return true; // keep channel open for async
    }

    if (msg.action === "PING") {
      sendResponse({ ok: !isReloading });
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

  // ─── Extract all question fields from the rendered form ───────────────────
  function extractFormFields() {
    const fields = [];

    // Google Forms renders questions inside [data-params] divs or role="listitem"
    const questionContainers = document.querySelectorAll(
      '[role="listitem"], .freebirdFormviewerViewItemsItemItem',
    );

    questionContainers.forEach((container, idx) => {
      // Question title
      const titleEl =
        container.querySelector('[role="heading"]') ||
        container.querySelector(".freebirdFormviewerViewItemsItemItemTitle") ||
        container.querySelector(".M7eMe");

      if (!titleEl) return;
      const title = titleEl.innerText.trim();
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

      if (isGrid) {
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

      const required =
        container.querySelector('[aria-required="true"]') !== null ||
        container.querySelector(
          ".freebirdFormviewerViewItemsItemRequiredAsterisk",
        ) !== null;

      fields.push({ id: `field_${idx}`, title, type, options, required });
    });

    return fields;
  }

  // ─── Dropdowns are filled through a pre-filled link ───────────────────────
  // Their menus do not respond reliably to simulated clicks, but Google Forms
  // selects the value itself when it is passed as entry.<id>=<value>.
  // Returns that link, or null when no dropdown needs filling.
  function getPrefillUrl(answers) {
    const url = new URL(location.href);
    let needed = false;

    document.querySelectorAll('[role="listitem"]').forEach((container) => {
      const title = container.querySelector('[role="heading"]')?.innerText.trim();
      if (!title || !Object.prototype.hasOwnProperty.call(answers, title)) return;

      const question = readQuestionData(container);
      if (question?.type !== 3) return; // 3 = dropdown

      const answer = answers[title];
      const options = [...container.querySelectorAll('[role="option"]')].filter(
        (o) => o.getAttribute("data-value") === answer,
      );
      if (!options.length) return;
      if (options.some((o) => o.getAttribute("aria-selected") === "true")) return;

      url.searchParams.set(`entry.${question.entryId}`, answer);
      needed = true;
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

  async function fillForm(answers, autoSubmit, knownTitles) {
    const total = Object.keys(answers || {}).length;
    if (total === 0) return { filled: 0, total, submitting: false };

    // Compare the page with the saved form before anything is changed
    const onPage = extractFormFields();
    const missing = Object.keys(answers).filter(
      (title) => !onPage.some((f) => f.title === title),
    );
    const added = knownTitles
      ? onPage
          .filter((f) => f.type !== "unsupported" && !knownTitles.includes(f.title))
          .map((f) => f.title)
      : [];

    const questionContainers = document.querySelectorAll(
      '[role="listitem"], .freebirdFormviewerViewItemsItemItem',
    );

    const succeeded = new Set();
    const failed = new Set();

    // One question at a time: opening a dropdown must not overlap other clicks
    for (const container of questionContainers) {
      const titleEl =
        container.querySelector('[role="heading"]') ||
        container.querySelector(".freebirdFormviewerViewItemsItemItemTitle") ||
        container.querySelector(".M7eMe");

      if (!titleEl) continue;
      const title = titleEl.innerText.trim();
      if (!Object.prototype.hasOwnProperty.call(answers, title)) continue;

      let ok = false;
      try {
        ok = await fillQuestion(container, answers[title]);
      } catch (err) {
        console.error("FormBot could not fill:", title, err);
      }
      (ok ? succeeded : failed).add(title);
    }

    failed.forEach((title) => succeeded.delete(title));
    const filled = succeeded.size;

    // Only auto-submit when every saved answer made it into the form
    const submitBtn = findSubmitButton();
    const submitting = Boolean(autoSubmit && filled === total && submitBtn);

    if (submitting) {
      // Delayed so the response reaches the background before the page changes
      setTimeout(() => submitBtn.click(), 800);
    } else {
      showFillOverlay(filled, total, missing.length + added.length > 0);
    }

    return { filled, total, submitting, missing, added };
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

  async function showFillOverlay(filled, total, changed) {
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
