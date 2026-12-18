#!/usr/bin/env node
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import {
  buildSchedule, judgeRows, readNames, readScores, resultRows, roundTimes, scheduleRows, scoresheetRows, scoreTeams, skippedNote, toCsv,
} from "../src/index.js";

const HELP = `Usage:
  node bin/cli.js init <folder>
  node bin/cli.js schedule --teams <file or count> --judges <file or count>
                           [--visits 3] [--start 10:00 --minutes 7]
                           [--scoresheet <new file>] [--json]
  node bin/cli.js score <scores.csv> [--top 0.1] [--judges] [--json]

init      Creates a folder with example teams.csv and judges.csv to edit.
schedule  Prints each judge's route by round. List teams in walking order.
          --start and --minutes (per round) add times and the finish time.
          --scoresheet also writes a CSV with one row per visit to fill in.
score     Prints the ranking from a filled-in score sheet.
          --judges prints how strict or generous each judge was instead.

Results go to stdout as CSV, or JSON with --json. Notes and errors go to
stderr, and the exit code is 1 if something went wrong. Nothing is prompted
for, and existing files are never overwritten.`;

const option = { string: { type: "string" }, flag: { type: "boolean", default: false } };
const number = (value, name) => {
  if (value.trim() === "" || !Number.isFinite(Number(value))) throw new Error(`--${name} must be a number.`);
  return Number(value);
};
const print = (json, data, rows) => process.stdout.write(json ? `${JSON.stringify(data, null, 2)}\n` : toCsv(rows));

function read(path) {
  if (!existsSync(path)) throw new Error(`Can't find ${path}.`);
  return readFileSync(path, "utf8");
}

function create(path, text) {
  if (existsSync(path)) throw new Error(`${path} already exists, so it was left alone.`);
  writeFileSync(path, text);
  console.error(`Created ${path}`);
}

function names(value, label) {
  if (value === undefined) throw new Error(`Missing --${label.toLowerCase()}s.`);
  if (/^\d+$/.test(value)) return Array.from({ length: Number(value) }, (_, i) => `${label} ${i + 1}`);
  return readNames(read(value));
}

const commands = {
  init(args) {
    const { positionals } = parseArgs({ args, allowPositionals: true });
    const folder = positionals[0];
    if (!folder) throw new Error("Give a name for the folder, such as my-event.");
    mkdirSync(folder, { recursive: true });
    const list = (label, n) => toCsv([[label.toLowerCase()], ...names(String(n), label).map((name) => [name])]);
    create(join(folder, "teams.csv"), list("Team", 10));
    create(join(folder, "judges.csv"), list("Judge", 5));
    console.error(`
Next:
  1. Put your own names in both files, one per line. List teams in walking order.
  2. node bin/cli.js schedule --teams ${join(folder, "teams.csv")} --judges ${join(folder, "judges.csv")} --scoresheet ${join(folder, "scores.csv")} > ${join(folder, "schedule.csv")}
  3. Fill in scores.csv during judging.
  4. node bin/cli.js score ${join(folder, "scores.csv")} > ${join(folder, "results.csv")}`);
  },

  schedule(args) {
    const { values } = parseArgs({
      args,
      options: {
        teams: option.string, judges: option.string, scoresheet: option.string,
        start: option.string, minutes: option.string,
        visits: { type: "string", default: "3" }, json: option.flag,
      },
    });
    const plan = buildSchedule(names(values.teams, "Team"), names(values.judges, "Judge"), {
      visits: number(values.visits, "visits"),
    });
    if ((values.start === undefined) !== (values.minutes === undefined)) throw new Error("Use --start and --minutes together.");
    const count = plan[0].rounds.length;
    const times = values.start && roundTimes(count, values.start, number(values.minutes, "minutes"));
    if (values.scoresheet) create(values.scoresheet, toCsv(scoresheetRows(plan)));
    console.error(`${count} rounds${times ? `, done by ${times.end}` : ""}.`);
    print(values.json, plan, scheduleRows(plan, times?.starts));
  },

  score(args) {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { top: { type: "string", default: "0.1" }, judges: option.flag, json: option.flag },
    });
    if (!positionals[0]) throw new Error("Give a CSV file of scores.");
    const { marks, skipped } = readScores(read(positionals[0]));
    if (skipped.length > 0) {
      console.error(`${skippedNote(skipped)} Rows: ${skipped.map((s) => s.row).join(", ")}`);
    }
    const result = scoreTeams(marks, { topFraction: number(values.top, "top") });
    print(values.json, { ...result, skipped }, values.judges ? judgeRows(result) : resultRows(result));
  },
};

const [command, ...args] = process.argv.slice(2);
try {
  if (!command || ["help", "--help", "-h"].includes(command) || args.includes("--help")) console.log(HELP);
  else if (Object.hasOwn(commands, command)) commands[command](args);
  else throw new Error(`There is no "${command}" command. Try --help.`);
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 1;
}
