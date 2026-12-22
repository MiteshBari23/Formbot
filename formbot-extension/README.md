# 🤖 FormBot – Google Forms Auto-Filler Chrome Extension

> Set your answers once. FormBot fills your recurring Google Forms automatically — on a schedule you define.

---

## ✨ Features

| Feature | Details |
|---|---|
| 🔍 **Auto Field Extraction** | Opens the form and reads all fields automatically |
| ✏️ **One-Time Setup** | Enter your answers once; FormBot reuses them forever |
| ⏰ **Scheduling** | Daily, weekly (pick days), or one-time auto-fill |
| ✅ **Auto-Submit** | Optional: submit the form without any interaction |
| 🔔 **Smart Popup** | If auto-submit is off, shows a popup with a one-click Submit button |
| 🔒 **100% Local** | All data stored on-device via Chrome Storage — nothing sent to servers |
| 📝 **Edit Saved Forms** | Change answers, nickname, link or schedule at any time |
| 🎲 **Dummy Data** | Fill a form with made-up answers to try it out |
| 📅 **Today and Now** | Date and time answers can use the day and time of filling |
| 📊 **Run Status** | Each form shows its next run and last result |
| ⚠️ **Change Warnings** | Tells you when questions were renamed, removed or added |
| ⏳ **Missed Runs** | Asks before filling a run that is more than 10 minutes late |
| ➕ **Add This Tab** | Add the Google Form you are viewing in one click |
| 💾 **Export / Import** | Back up forms or move them between browsers |
| 🎨 **Themes** | Match system, light, dark or high contrast |

---

## 📦 Installation

Install FormBot from the Chrome Web Store or Microsoft Edge Add-ons.

### Loading from source (Developer Mode):

1. **Download / unzip** this folder somewhere on your computer
2. Open Chrome and go to: `chrome://extensions`
3. Toggle **"Developer mode"** ON (top-right switch)
4. Click **"Load unpacked"**
5. Select the `formbot-extension` folder
6. The 🤖 FormBot icon will appear in your toolbar!

> **Tip:** Pin the extension by clicking the puzzle icon → FormBot → pin icon.

---

## 🚀 How to Use

### Adding a Form

1. Click the FormBot icon in your toolbar
2. Go to the **"+ Add Form"** tab
3. **Step 1 – Link:** Paste your Google Form link, optionally add a nickname → click "Load Questions"
4. **Step 2 – Answers:** Fill in your answers for each question (this is done once)
5. **Step 3 – Schedule:** 
   - Toggle **Auto Submit** if you want it to submit without asking
   - Toggle **Schedule** and pick a time + repeat pattern
6. Click **"Save Form"**

If the popup closes part-way through, your progress is restored the next time you open it.

You can also open a Google Form, click the FormBot icon and choose **"+ Add the form on this tab"**.

### Today's Date and Current Time

On date and time questions, tick **Use today's date** or **Use the current time** to have the value set each time the form is filled.

### Results and Form Changes

Each saved form shows its next scheduled run and last result. If a fill finds that questions were renamed, removed or added, click **Review changes** to update your answers.

### Missed Runs

If the browser was closed or the computer asleep and a run is more than 10 minutes late, FormBot does not fill it. It shows a notification with a **Fill now** button.

### Export and Import

In **Settings**, export your forms to a file and import it in another browser. The file contains your answers, so keep it private. Imported forms arrive with schedules paused and Auto Submit off.

### Editing a Form

Click **Edit** on a saved form, change what you need and click **Save Form**. **Cancel** leaves it as it was.

### Dummy Data

Click **"Add Dummy Data"** after pasting a link, or **"Generate Dummy Data"** on the answers step. Answers you typed yourself are kept.

While a form contains dummy answers, Auto Submit and scheduling are off: FormBot fills it and you click Submit. Replace every dummy answer to turn those options back on. Only submit dummy data to forms you own or are allowed to test.

Grid questions and other unsupported items are skipped. On a required file upload, FormBot fills everything else and stops so you can attach the file.

### Themes and Feedback

Choose a color theme in **Settings**. Use **Report a bug** or **Suggest a feature** there to send feedback through a Google Form.

### Filling a Form Manually

- Go to **My Forms** tab → click **"▶ Fill Now"** on any saved form
- A new tab opens, FormBot fills it, and either auto-submits or shows the overlay

### Scheduling

- When the scheduled time hits, FormBot opens the form in a background tab, fills it, and either:
  - **Auto-submits** (if enabled and every saved answer was filled) → shows a notification once the confirmation page loads
  - **Brings the tab to front** with the submit overlay

---

## 📁 File Structure

```
formbot-extension/
├── manifest.json          # Extension config (MV3)
├── background.js          # Service worker: scheduling + alarms
├── content.js             # Injected into Google Forms: extraction + filling
├── icons/
│   ├── icon16.png
│   ├── icon48.png
│   └── icon128.png
└── popup/
    ├── popup.html         # Extension popup UI
    ├── popup.js           # All popup logic
    ├── dummy.js           # Dummy data generator
    ├── transfer.js        # Export and import
    ├── theme.js           # Color themes
    └── config.js          # Support and feedback links
```

---

## ⚙️ Permissions Explained

| Permission | Why |
|---|---|
| `storage` | To save form configurations locally |
| `alarms` | To schedule automatic form-fills |
| `notifications` | To show "Form Submitted" Chrome notifications |
| Access to `docs.google.com/forms` and `forms.gle` | To read and fill your Google Forms |

---

## 🔮 Future Ideas

- [ ] Support for Microsoft Forms / Typeform
- [ ] Multiple answer profiles per form (e.g., "Present" / "Absent")
- [ ] Google Calendar integration for smart scheduling
- [x] Export/import form configs

---

## 🐛 Known Limitations

- Google Forms occasionally changes their internal DOM structure; field extraction may need updates
- Forms that require sign-in must be opened in a signed-in Chrome profile
- The extension won't work on PDFs or non-Google-Forms pages
- Time questions are only recognised when Google Forms is displayed in English

---

*Built with ❤️ — no frameworks, no servers, just Chrome APIs.*
