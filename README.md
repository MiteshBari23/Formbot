<div align="center">

<img src="assets/hero.svg" alt="FormBot - Google Forms Auto-Filler" width="100%"/>

<br/>

[![Manifest V3](https://img.shields.io/badge/Manifest-V3-4f46e5?style=for-the-badge&logo=googlechrome&logoColor=white)](formbot-extension/manifest.json)
[![Version](https://img.shields.io/badge/version-1.5.0-0ea5e9?style=for-the-badge)](https://github.com/MiteshBari23/Formbot/releases)
[![Privacy](https://img.shields.io/badge/data-100%25%20local-22c55e?style=for-the-badge&logo=letsencrypt&logoColor=white)](privacypolicy.html)
[![No dependencies](https://img.shields.io/badge/dependencies-0-f59e0b?style=for-the-badge)](#-built-with)
[![Stars](https://img.shields.io/github/stars/MiteshBari23/Formbot?style=for-the-badge&logo=github&color=facc15)](https://github.com/MiteshBari23/Formbot/stargazers)

**[Install](#-installation)** ·
**[Features](#-features)** ·
**[How it works](#-how-it-works)** ·
**[Roadmap](#-roadmap)** ·
**[Support](#-support-the-project)**

</div>

---

## 🤔 Why FormBot?

Daily attendance. Weekly timesheet. Morning health check-in. Standup updates.
You type the **same answers into the same Google Form** again and again.

FormBot does it for you. Save your answers once, pick a schedule, and it opens the form, fills it in and submits it, all in the background.

<img src="assets/flow.svg" alt="Paste the link, answer once, pick a schedule, done" width="100%"/>

---

## ✨ Features

<table>
<tr>
<td width="33%" valign="top">

### ⏰ Scheduling
Daily, weekly (pick the days) or one-time runs. Each form shows its **next run** and **last result**.

</td>
<td width="33%" valign="top">

### ✅ Auto-submit
Fully hands-free, or show a one-click **Submit** overlay when you want the final say.

</td>
<td width="33%" valign="top">

### 🔍 Auto field extraction
Paste the link and FormBot reads every question. You can also add the form on the **current tab** in one click.

</td>
</tr>
<tr>
<td valign="top">

### 📅 Today and now
Date and time questions can use the **day and time of filling**, so they're always right.

</td>
<td valign="top">

### ⚠️ Change warnings
Questions renamed, removed or added? FormBot tells you and lets you **review the changes**.

</td>
<td valign="top">

### ⏳ Missed-run protection
Computer asleep? Runs more than 10 minutes late are **not filled blindly**. You get a **Fill now** button.

</td>
</tr>
<tr>
<td valign="top">

### 🎲 Dummy data
Try a form with made-up answers. Auto-submit stays off while dummy answers are present.

</td>
<td valign="top">

### 💾 Export and import
Back up your forms or move them between browsers. Imports arrive **paused and with auto-submit off**.

</td>
<td valign="top">

### 🎨 Themes
Match system, light, dark or **high contrast**.

</td>
</tr>
</table>

> 🔒 **Everything stays on your device.** Answers live in Chrome storage. There are no servers, accounts or tracking. Read the [privacy policy](privacypolicy.html).

---

## 📦 Installation

### From a store

Install FormBot from the **Chrome Web Store** or **Microsoft Edge Add-ons**.

### From source (developer mode)

```bash
git clone https://github.com/MiteshBari23/Formbot.git
```

1. Open `chrome://extensions` (or `edge://extensions`)
2. Turn on **Developer mode**
3. Click **Load unpacked** and choose the [`formbot-extension`](formbot-extension) folder
4. Pin the 🤖 icon from the puzzle menu

---

## 🚀 How it works

<details open>
<summary><b>➕ Add a form</b></summary>

<br/>

| Step | What you do |
|:---:|---|
| **1 · Link** | Paste the Google Form link and give it a nickname, e.g. *Daily Attendance* |
| **2 · Answers** | Fill in each answer once. Progress is restored if the popup closes |
| **3 · Schedule** | Toggle **Auto Submit** and **Schedule**, choose a time and *Daily*, *Weekly* or *Once* |

Then hit **Save Form**. 🎉

</details>

<details>
<summary><b>▶️ Fill now, manually</b></summary>

<br/>

Open **My Forms** and click **Fill Now** on any saved form. A tab opens, FormBot fills it, then auto-submits or shows the submit overlay.

</details>

<details>
<summary><b>🕒 What happens at the scheduled time</b></summary>

<br/>

```mermaid
flowchart LR
    A[⏰ Alarm fires] --> B[Open form in background tab]
    B --> C[Fill saved answers]
    C --> D{Auto-submit<br/>and all answers filled?}
    D -- Yes --> E[✅ Submit + notification]
    D -- No --> F[👆 Tab to front with Submit overlay]
```

</details>

<details>
<summary><b>🧩 Unsupported questions</b></summary>

<br/>

Grid questions and other unsupported items are skipped. On a required file upload, FormBot fills everything else and stops so you can attach the file.

</details>

---

## ⚙️ Permissions, explained

| Permission | Why it's needed |
|---|---|
| `storage` | Save your form setups on your device |
| `alarms` | Trigger scheduled runs |
| `notifications` | Tell you when a form was submitted or a run was missed |
| `docs.google.com/forms/*`, `forms.gle/*` | Read and fill Google Forms, and nothing else |

---

## 🛠️ Built with

Plain **JavaScript**, **HTML** and **CSS** on Chrome **Manifest V3**. No frameworks, no build step, no servers.

```
formbot-extension/
├── manifest.json     # MV3 config
├── background.js     # Service worker: alarms and scheduling
├── content.js        # Injected into Google Forms: extract and fill
├── icons/
└── popup/            # popup.html, popup.js, dummy.js, transfer.js, theme.js, config.js
```

---

## 🔮 Roadmap

- [x] Dummy data, edit forms, themes
- [x] Run status, missed runs, change warnings
- [x] Export and import
- [x] Multi-page forms, including forms that skip sections based on answers
- [ ] Multiple answer profiles per form, e.g. *Present* / *Absent*
- [ ] Firefox support
- [ ] Microsoft Forms and Typeform

## 🐛 Known limitations

- Google may change its form markup, so extraction can need updates
- Forms that need sign-in must be open in a signed-in browser profile
- Time questions are recognised only when Google Forms is shown in English

---

## 🤝 Contributing

Bug reports, ideas and pull requests are welcome.

1. Fork the repo and create a branch
2. Load the extension unpacked and test on a form you own
3. Open a pull request describing the change

Found a bug or want a feature? Use **Settings → Report a bug / Suggest a feature** inside the extension, or open an issue.

> ⚠️ Use FormBot for **your own recurring forms**. Don't use it to spam forms, stuff polls or bypass submission limits.

## ☕ Support the project

If FormBot saves you time, a ⭐ on GitHub, a store review, or [a coffee on Ko-fi](https://ko-fi.com/mit) helps a lot.

<div align="center">

<br/>

**Built with ❤️ and zero frameworks.**

</div>
