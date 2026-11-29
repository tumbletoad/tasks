// The quick capture's reading (parse.ts): each shortcut, the words that only look like one, a
// shortcut the person kept as text, and the view's own area.
import { describe, expect, test } from "vitest";
import { groupSuggestions, groupTyped, HERE_KEY, parseCapture, slugOf } from "./parse.ts";

/** Thursday 12 November 2026. */
const TODAY = "2026-11-12";
const AREAS = [
  { id: "a_work", title: "Client work" },
  { id: "a_home", title: "Home" },
  { id: "a_cafe", title: "Café" },
];
const PROJECTS = [
  { id: "p_lumen", title: "Lumen Health", parent: "a_work" },
  { id: "p_garden", title: "Garden", parent: "a_home" },
  { id: "p_repairs", title: "Repairs", parent: "a_home" },
  { id: "p_repairs2", title: "Repairs", parent: "a_cafe" },
];
const ctx = { today: TODAY, areas: AREAS, projects: PROJECTS };
const read = (text: string, more: Partial<Parameters<typeof parseCapture>[1]> = {}) =>
  parseCapture(text, { ...ctx, ...more });
const dueOf = (text: string) => read(text).draft?.due;

describe("[A5.3.13.web.capture] a quick capture reads its shortcuts and leaves the rest as the title", () => {
  test("dates: today, tomorrow, weekdays, next week, in N days, +3d, 20 nov and ISO", () => {
    expect(dueOf("Call the plumber today")).toBe(TODAY);
    expect(dueOf("Call the plumber tomorrow")).toBe("2026-11-13");
    // A weekday is the next one, today on that day.
    expect(dueOf("Water plants thu")).toBe(TODAY);
    expect(dueOf("Water plants fri")).toBe("2026-11-13");
    expect(dueOf("Water plants Monday")).toBe("2026-11-16");
    expect(dueOf("Water plants saturday")).toBe("2026-11-14");
    expect(dueOf("Plan the move next week")).toBe("2026-11-16");
    expect(dueOf("Renew the permit in 3 days")).toBe("2026-11-15");
    expect(dueOf("Renew the permit in 2 weeks")).toBe("2026-11-26");
    expect(dueOf("Renew the permit in 1 day")).toBe("2026-11-13");
    expect(dueOf("Renew the permit +3d")).toBe("2026-11-15");
    expect(dueOf("Renew the permit +2w")).toBe("2026-11-26");
    expect(dueOf("Send invoice 20 nov")).toBe("2026-11-20");
    expect(dueOf("Send invoice Nov 20")).toBe("2026-11-20");
    expect(dueOf("Send invoice 3rd december")).toBe("2026-12-03");
    // A day already past this year is next year's.
    expect(dueOf("Send invoice 2 jan")).toBe("2027-01-02");
    expect(dueOf("Send invoice 1 nov 2026")).toBe("2026-11-01");
    expect(dueOf("Send invoice 2026-12-24")).toBe("2026-12-24");
    expect(read("Send invoice 20 nov").title).toBe("Send invoice");
  });

  test("a lead word goes with its date, and only the first date applies", () => {
    const capture = read("Pay rent by fri and book the van 20 nov");
    expect(capture.draft?.due).toBe("2026-11-13");
    expect(capture.title).toBe("Pay rent and book the van 20 nov");
    expect(capture.chips[0]).toMatchObject({ kind: "due", text: "by fri" });
    expect(read("Due to the storm, check the roof").draft?.due).toBeUndefined();
  });

  test("words that only look like dates stay text", () => {
    for (const text of [
      "Clean the sun lounger",
      "Read the sat nav manual",
      "Ask tom about the roof",
      "Fix the wed page",
      "Review the may release",
      "Book 30 feb",
      "Meet at 11/12",
      "Order 20 novelties",
      "Plan in 3 weeksend",
      "Fix 2026-02-30 bug",
      "friday's notes",
    ]) {
      const capture = read(text);
      expect(capture.chips, text).toEqual([]);
      expect(capture.title, text).toBe(text);
    }
  });

  test("p1 to p3 set the priority, p4 none; other p words stay text", () => {
    expect(read("Fix the login p1").draft).toMatchObject({ title: "Fix the login", priority: 1 });
    expect(read("P2 Fix the login").draft?.priority).toBe(2);
    expect(read("Fix the login p3").draft?.priority).toBe(3);
    expect(read("Fix the login p4").draft?.priority).toBe(4);
    for (const text of ["Upgrade to p10", "Move mp3 files", "Tune p0 alerts", "p1x review"]) {
      expect(read(text).chips, text).toEqual([]);
    }
    // A second priority stays in the title.
    expect(read("p1 compare p2 plans").draft).toMatchObject({
      title: "compare p2 plans",
      priority: 1,
    });
  });

  test("#area and #area/project by name or slug, a project alone when it is the only one", () => {
    expect(read("Draft the brief #client-work").draft).toMatchObject({
      title: "Draft the brief",
      area: "Client work",
      inbox: false,
    });
    expect(read("Draft the brief #Client-Work/lumen-health").draft).toMatchObject({
      area: "Client work",
      project: "Lumen Health",
    });
    expect(read("Weed the beds #garden").draft).toMatchObject({ area: "Home", project: "Garden" });
    // An accent is matched without it.
    expect(read("Order beans #cafe").draft?.area).toBe("Café");
    // Two projects of that name: the text stays text.
    expect(read("Fix the tap #repairs").chips).toEqual([]);
    expect(read("Fix the tap #home/repairs").draft?.project).toBe("Repairs");
    for (const text of ["Close issue #3", "Fix #nowhere", "Ask #home/nowhere", "Tag #", "a#home"]) {
      const capture = read(text);
      expect(capture.chips, text).toEqual([]);
      expect(capture.title, text).toBe(text);
    }
  });

  test("@person waits on them; an address or a lone @ stays text", () => {
    expect(read("Contract signed @Ana").draft).toMatchObject({
      title: "Contract signed",
      status: "waiting",
      waiting_on: "Ana",
      inbox: false,
    });
    for (const text of ["Mail ana@example.com", "Meet @ noon", "Ping @, then"]) {
      expect(read(text).chips, text).toEqual([]);
    }
  });

  test("effort:<level> sizes the task by one of the space's levels, in any case; anything else stays text", () => {
    const efforts = ["XS", "S", "M", "Half day"];
    const sized = read("Fold the poster effort:m tomorrow", { efforts });
    expect(sized.title).toBe("Fold the poster");
    expect(sized.chips).toMatchObject([
      { kind: "effort", text: "effort:m", effort: "M" },
      { kind: "due" },
    ]);
    expect(sized.draft).toMatchObject({ title: "Fold the poster", effort: "M" });
    // A level's name with a space takes the words after it.
    expect(read("Paint the shed effort:half DAY", { efforts }).draft).toMatchObject({
      title: "Paint the shed",
      effort: "Half day",
    });
    // A name the space lacks, a bare level, another spelling, a second effort: text.
    for (const text of [
      "Fix it effort:XL",
      "Fix it M",
      "Fix it size:M",
      "Fix it ~M",
      "Fix it effort:",
    ]) {
      expect(read(text, { efforts }).title).toBe(text);
      expect(read(text, { efforts }).draft?.effort).toBeUndefined();
    }
    expect(read("Fix it effort:S effort:M", { efforts })).toMatchObject({
      title: "Fix it effort:M",
      draft: { effort: "S" },
    });
    // Kept as text, it goes back into the title.
    const key = sized.chips[0]?.key ?? "";
    expect(read("Fold the poster effort:m", { efforts, kept: new Set([key]) }).title).toBe(
      "Fold the poster effort:m",
    );
  });

  test("* alone stars the task; a star inside a word stays text", () => {
    expect(read("Book flights *").draft).toMatchObject({ title: "Book flights", focus: true });
    expect(read("Rate it 5* or more").chips).toEqual([]);
    expect(read("Fix the ** bold").chips).toEqual([]);
  });

  test("without an area or a person a capture goes to the Inbox; shortcuts alone give no task", () => {
    expect(read("Buy milk tomorrow p2").draft).toMatchObject({ inbox: true, due: "2026-11-13" });
    expect(read("Buy milk").draft).toEqual({ title: "Buy milk", inbox: true });
    expect(read("p1 tomorrow *").draft).toBeUndefined();
    expect(read("   ").draft).toBeUndefined();
  });

  test("a shortcut the person kept stays text, and only that one", () => {
    const first = read("Plan Monday standup p1");
    const due = first.chips.find((chip) => chip.kind === "due");
    expect(due?.key).toBe("due:monday");
    const kept = read("Plan Monday standup p1", { kept: new Set([due?.key ?? ""]) });
    expect(kept.title).toBe("Plan Monday standup");
    expect(kept.draft).toMatchObject({ priority: 1 });
    expect(kept.draft?.due).toBeUndefined();
    // A lead kept as text keeps its date with it.
    const by = read("Pay rent by fri", { kept: new Set(["due:by fri"]) });
    expect(by.title).toBe("Pay rent by fri");
    expect(by.chips).toEqual([]);
  });

  test("the view's area applies unless the text names another or the person turns it off", () => {
    const here = { area: "a_home", project: "p_garden" };
    expect(read("Weed the beds", { here }).draft).toMatchObject({
      area: "Home",
      project: "Garden",
      inbox: false,
    });
    expect(read("Weed the beds", { here }).chips[0]).toMatchObject({
      kind: "area",
      fromView: true,
    });
    expect(read("Draft the brief #client-work", { here }).draft).toMatchObject({
      area: "Client work",
    });
    expect(read("Draft the brief #client-work", { here }).draft?.project).toBeUndefined();
    expect(read("Weed the beds", { here, kept: new Set([HERE_KEY]) }).draft?.inbox).toBe(true);
  });

  test("chips keep the order of the text and say which words they took", () => {
    const capture = read("* Fix the sink tomorrow #home p2 @Jonas");
    expect(capture.chips.map((chip) => [chip.kind, chip.text])).toEqual([
      ["star", "*"],
      ["due", "tomorrow"],
      ["area", "#home"],
      ["priority", "p2"],
      ["waiting", "@Jonas"],
    ]);
    expect(capture.title).toBe("Fix the sink");
  });

  test("the area type-ahead finds what is typed at the caret", () => {
    expect(slugOf("Client work")).toBe("client-work");
    expect(groupTyped("Fix #ho", 7)).toEqual({ start: 4, typed: "#ho" });
    expect(groupTyped("Fix #ho now", 7)).toEqual({ start: 4, typed: "#ho" });
    expect(groupTyped("Fix #honow", 7)).toBeUndefined();
    expect(groupTyped("Fix it", 6)).toBeUndefined();
    expect(groupSuggestions("#ho", AREAS, PROJECTS).map((s) => s.insert)).toEqual(["#home"]);
    expect(groupSuggestions("#home/", AREAS, PROJECTS).map((s) => s.insert)).toEqual([
      "#home/garden",
      "#home/repairs",
    ]);
    expect(groupSuggestions("#ga", AREAS, PROJECTS).map((s) => s.insert)).toEqual(["#home/garden"]);
  });

  test("on a tree space a capture on a screen at any depth goes into that project, named by its ID", () => {
    const kitchen = { id: "p_kitchen", title: "Kitchen", parent: "p_reno" };
    const capture = read("Order oak samples", {
      projects: [...PROJECTS, kitchen],
      here: { area: "a_home", project: "p_kitchen" },
      tree: true,
    });
    expect(capture.chips[0]).toMatchObject({ kind: "area", project: kitchen, fromView: true });
    expect(capture.draft).toEqual({
      title: "Order oak samples",
      inbox: false,
      project: "p_kitchen",
    });
    // At the top of a tree, the screen's project is the area.
    expect(read("Check the boiler", { here: { area: "a_home" }, tree: true }).draft).toEqual({
      title: "Check the boiler",
      inbox: false,
      area: "Home",
    });
  });

  test("on a tree space #name names a project at any depth, alone or with the levels above it, and is suggested so", () => {
    const tops = [
      { id: "p_home", title: "Home" },
      { id: "p_writing", title: "Writing" },
    ];
    const below = [
      { id: "p_reno", title: "Renovation", parent: "p_home" },
      { id: "p_kitchen", title: "Kitchen", parent: "p_reno" },
      { id: "p_worktop", title: "Worktop", parent: "p_kitchen" },
      { id: "p_notes1", title: "Notes", parent: "p_home" },
      { id: "p_essays", title: "Essays", parent: "p_kitchen" },
      { id: "p_essays2", title: "Essays", parent: "p_writing" },
      { id: "p_notes2", title: "Notes", parent: "p_writing" },
    ];
    const tree = (text: string, archived?: Parameters<typeof parseCapture>[1]["archived"]) =>
      read(text, { areas: tops, projects: below, tree: true, ...(archived ? { archived } : {}) });
    const filed = (text: string) => tree(text).draft;

    expect(filed("Fit hinges #worktop")).toEqual({
      title: "Fit hinges",
      inbox: false,
      project: "p_worktop",
    });
    expect(filed("Fit hinges #renovation/kitchen")?.project).toBe("p_kitchen");
    expect(filed("Fit hinges #home/renovation/kitchen")?.project).toBe("p_kitchen");
    expect(filed("Fit hinges #home")).toEqual({ title: "Fit hinges", inbox: false, area: "Home" });
    // Two projects of one name at one depth: the levels above say which.
    expect(tree("Sort #notes").chips).toEqual([]);
    expect(filed("Sort #home/notes")?.project).toBe("p_notes1");
    // At two depths, the one nearest the top.
    expect(filed("Read #essays")?.project).toBe("p_essays2");
    // A path that is not the tree's names nothing.
    expect(tree("Fit #home/kitchen").chips).toEqual([]);
    // An archived project's name means it, and files nothing.
    const shelf = { areas: [], projects: [{ id: "p_attic", title: "Attic", parent: "p_reno" }] };
    expect(tree("Clear #attic", shelf)).toMatchObject({ chips: [], archived: "Attic" });

    const suggested = (typed: string) =>
      groupSuggestions(typed, tops, below, 5, true).map((s) => s.insert);
    expect(suggested("#k")).toEqual(["#kitchen"]);
    expect(suggested("#wo")).toEqual(["#worktop"]);
    expect(suggested("#no")).toEqual(["#home/notes", "#writing/notes"]);
    expect(suggested("#kitchen/")).toEqual(["#kitchen/worktop", "#kitchen/essays"]);
    // Each suggestion is read back as the project it offers, a top one before one below.
    const notes = [{ id: "p_notes", title: "Notes" }, ...tops];
    const offered = groupSuggestions("#no", notes, below, 5, true);
    expect(offered.map((o) => o.insert)).toEqual(["#notes", "#home/notes", "#writing/notes"]);
    for (const one of offered) {
      const chip = read(`Sort ${one.insert}`, { areas: notes, projects: below, tree: true })
        .chips[0];
      expect(chip).toMatchObject({
        area: one.area,
        ...(one.project ? { project: one.project } : {}),
      });
    }
    const chosen = groupSuggestions("#wor", tops, below, 5, true)[0];
    expect(chosen).toMatchObject({ area: { id: "p_home" }, project: { id: "p_worktop" } });
  });

  test("an archived group's name means it and files nothing there: never a live project of the same name; #area/project still picks the live one", () => {
    const garden = { id: "a_garden", title: "Garden" };
    const shed = { id: "p_shed", title: "Shed", parent: "a_home" };
    const archived = { areas: [garden], projects: [shed] };
    const live = read("Weed the beds #garden", { areas: [...AREAS, garden] });
    expect(live.chips).toMatchObject([{ kind: "area", area: garden }]);

    const after = read("Weed the beds #garden", { archived });
    expect(after.chips).toEqual([]);
    expect(after.archived).toBe("Garden");
    expect(after.title).toBe("Weed the beds #garden");
    expect(after.draft).toEqual({ title: "Weed the beds #garden", inbox: true });

    expect(read("Weed #home/garden", { archived }).draft).toMatchObject({
      area: "Home",
      project: "Garden",
    });
    expect(read("Weed #home/garden", { archived }).archived).toBeUndefined();
    expect(read("Paint #shed", { archived })).toMatchObject({ chips: [], archived: "Shed" });
    expect(read("Paint #home/shed", { archived })).toMatchObject({ chips: [], archived: "Shed" });
    expect(read("Paint #garden/beds", { archived })).toMatchObject({ archived: "Garden" });
    // A live area of the name wins over an archived one.
    expect(
      read("Weed #home", { archived: { areas: [{ id: "a_old", title: "Home" }], projects: [] } }),
    ).toMatchObject({ chips: [{ kind: "area", area: { id: "a_home" } }] });
  });

  test("a project made without an area is named as an area and filed as the project it is", () => {
    const kiln = { id: "p_kiln", title: "Kiln" };
    const capture = read("Fire the pots #kiln", { areas: [...AREAS, kiln] });
    expect(capture.chips).toMatchObject([{ kind: "area", area: kiln }]);
    expect(capture.draft).toEqual({ title: "Fire the pots", inbox: false, project: "Kiln" });
    expect(read("Glaze", { areas: [...AREAS, kiln], here: { area: "p_kiln" } }).draft).toEqual({
      title: "Glaze",
      inbox: false,
      project: "Kiln",
    });
  });
});

describe("[A5.routines.capture] a capture that says a schedule is a routine you do", () => {
  const routine = (text: string, more: Partial<Parameters<typeof parseCapture>[1]> = {}) =>
    read(text, { tree: true, ...more });

  test("water the plants every saturday: its chip, its title and its draft", () => {
    const said = routine("water the plants every saturday");
    expect(said.title).toBe("water the plants");
    expect(said.chips).toMatchObject([
      { kind: "repeat", text: "every saturday", rule: "FREQ=WEEKLY;BYDAY=SA" },
    ]);
    expect(said.draft).toEqual({
      title: "water the plants",
      inbox: false,
      repeat: "every saturday",
    });
    expect(routine("stand-up weekdays at 9 p2 #home").draft).toEqual({
      title: "stand-up",
      inbox: false,
      repeat: "weekdays at 9",
      area: "Home",
      priority: 2,
    });
  });

  test("a schedule takes the place of a date, a star and the Inbox", () => {
    expect(routine("call mum every sunday tomorrow *").draft).toEqual({
      title: "call mum",
      inbox: false,
      repeat: "every sunday",
    });
  });

  test("a routine holds no effort: beside a schedule its words stay in the title", () => {
    const said = routine("effort:S water the plants every saturday", { efforts: ["S"] });
    expect(said.chips.map((c) => c.kind)).toEqual(["repeat"]);
    expect(said.draft).toEqual({
      title: "effort:S water the plants",
      inbox: false,
      repeat: "every saturday",
    });
  });

  test("on a space without routines, or kept as text, the words stay the title", () => {
    expect(read("water the plants every saturday").chips.map((c) => c.kind)).toEqual(["due"]);
    const kept = routine("water the plants every saturday", {
      kept: new Set([routine("water the plants every saturday").chips[0]?.key ?? ""]),
    });
    // The whole schedule stays text: no date takes "saturday" out of the title.
    expect(kept.chips).toEqual([]);
    expect(kept.title).toBe("water the plants every saturday");
    expect(routine("every now and then I water").draft?.repeat).toBeUndefined();
  });
});
