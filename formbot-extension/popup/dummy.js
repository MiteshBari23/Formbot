// dummy.js - made-up sample answers for trying out a form
// Values are deliberately fake: example.com addresses and 555-01xx phone numbers.

const DUMMY = {
  first: ["Alex", "Sam", "Priya", "Jordan", "Mina", "Ravi", "Noor", "Chris", "Lina", "Omar", "Tara", "Kiran"],
  last: ["Sample", "Tester", "Demo", "Placeholder", "Example", "Mock", "Trial", "Specimen"],
  street: ["Example Street", "Sample Road", "Demo Avenue", "Placeholder Lane"],
  city: ["Testville", "Sampleton", "Demo City", "Mockford", "Exampleburg"],
  company: ["Example Labs", "Sample Works", "Demo Industries", "Placeholder Co."],
  sentence: [
    "This is a sample answer.",
    "Test response, please ignore.",
    "Placeholder text for trying out the form.",
    "Demo entry created by FormBot.",
    "Example answer used for testing.",
  ],
};

function generateDummyAnswer(field, rand = Math.random) {
  const int = (min, max) => min + Math.floor(rand() * (max - min + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  const pad = (n) => String(n).padStart(2, "0");
  const title = String(field.title || "").toLowerCase();
  const has = (pattern) => pattern.test(title);

  const date = () => {
    const year = new Date().getFullYear();
    const y = has(/birth|\bdob\b/) ? int(year - 60, year - 18) : int(year - 1, year);
    return `${y}-${pad(int(1, 12))}-${pad(int(1, 28))}`;
  };
  const time = () => `${pad(int(8, 19))}:${pad(int(0, 59))}`;

  const options = (field.options || []).filter((o) => o && o !== "__other_option__");

  switch (field.type) {
    case "radio":
    case "dropdown":
      return options.length ? pick(options) : null;
    case "checkbox": {
      if (!options.length) return null;
      const chosen = options.filter(() => rand() < 0.4);
      return chosen.length ? chosen : [pick(options)];
    }
    case "date":
      return date();
    case "time":
      return time();
    case "datetime":
      return `${date()}T${time()}`;
    case "unsupported":
    case "file":
      return null;
  }

  const first = pick(DUMMY.first);
  const last = pick(DUMMY.last);

  if (has(/e-?mail/)) {
    return `${first}.${last}${int(1, 999)}@example.com`.toLowerCase();
  }
  if (has(/phone|mobile|whatsapp|contact (no|number)/)) {
    return `+1-202-555-01${pad(int(0, 99))}`;
  }
  if (has(/\bage\b/)) return String(int(18, 65));
  if (has(/pin ?code|zip|postal/)) return String(int(10000, 99999));
  if (has(/address/)) return `${int(1, 999)} ${pick(DUMMY.street)}, ${pick(DUMMY.city)}`;
  if (has(/\bcity\b|\btown\b/)) return pick(DUMMY.city);
  if (has(/company|organi[sz]ation|college|school|university/)) return pick(DUMMY.company);
  if (has(/first name/)) return first;
  if (has(/last name|surname/)) return last;
  if (has(/name/)) return `${first} ${last}`;
  if (has(/\broll\b|\bid\b|number|how many|\bqty\b|quantity/)) return String(int(1, 999));

  return pick(DUMMY.sentence);
}

if (typeof module !== "undefined") module.exports = { generateDummyAnswer };
